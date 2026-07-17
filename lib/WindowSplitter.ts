export type Orientation = 'horizontal' | 'vertical';
export type Mode = 'resize' | 'clip' | 'none';

export type SizeContext = {
	value: number;
	ratio: number;
	offset: number;
	length: number;
};

export interface Options {
	/** Separator bar orientation. Defaults to `aria-orientation`, then `'vertical'`. */
	orientation?: Orientation;
	/** How the primary pane is updated. Defaults to `'resize'`. */
	mode?: Mode;
	/** Arrow key step (value units). Defaults to `1`. */
	step?: number;
	/** PageUp / PageDown / Shift+Arrow step. Defaults to `10`. */
	page?: number;
	/**
	 * Fixed splitter: Enter toggles collapse; arrow keys are omitted.
	 * Defaults to `false`.
	 */
	fixed?: boolean;
	/** Container used for bounds. Defaults to `el.parentElement`. */
	container?: HTMLElement | null;
	/**
	 * CSS size written on the primary pane in `resize` mode.
	 * Default: `${value}%` (CSS unit — not a localized label).
	 * Example: `({ offset }) => `${offset}px``.
	 */
	formatSize?: (context: SizeContext) => string;
	/**
	 * Value announced via `aria-valuetext`.
	 * Default: `String(value)`.
	 * Example (fr): `(value) => `${value} %``.
	 */
	formatValue?: (value: number) => string;
}

export type Detail = {
	value: number;
	min: number;
	max: number;
	ratio: number;
	collapsed: boolean;
};

const defaultFormatSize = ({ value }: SizeContext) => `${value}%`;
const defaultFormatValue = (value: number) => String(value);

const defaults: Required<Omit<Options, 'container'>> & { container: HTMLElement | null } = {
	orientation: 'vertical',
	mode: 'resize',
	step: 1,
	page: 10,
	fixed: false,
	container: null,
	formatSize: defaultFormatSize,
	formatValue: defaultFormatValue,
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

const toNumber = (value: string | null, fallback: number): number => {
	const n = Number(value);

	return Number.isFinite(n) ? n : fallback;
};

const resolveOrientation = (el: HTMLElement, option?: Orientation): Orientation => {
	if (option) {
		return option;
	}

	const attr = el.getAttribute('aria-orientation');

	if ('horizontal' === attr || 'vertical' === attr) {
		return attr;
	}

	return 'vertical';
};

/**
 * Window splitter controller (APG-style).
 *
 * HTML is the source of truth for ARIA attributes on the focusable separator.
 * @see https://www.w3.org/WAI/ARIA/apg/patterns/windowsplitter/
 */
export default class WindowSplitter {
	el: HTMLElement;
	$container: HTMLElement;
	$primary: HTMLElement | null = null;

	orientation: Orientation;
	mode: Mode;
	step: number;
	page: number;
	fixed: boolean;
	formatSize: (context: SizeContext) => string;
	formatValue: (value: number) => string;

	private previousValue: number | null = null;
	private isMoving = false;
	private pointerId: number | null = null;
	/** Pointer position minus separator offset at grab time (avoids jump on thick hit targets). */
	private grabOffset = 0;
	private previousTouchAction = '';
	private resizeObserver: ResizeObserver | null = null;

	constructor(el: HTMLElement, options: Options = {}) {
		const opts = { ...defaults, ...options };

		this.el = el;
		this.orientation = resolveOrientation(el, options.orientation);
		this.mode = opts.mode;
		this.step = opts.step;
		this.page = opts.page;
		this.fixed = opts.fixed;
		this.formatSize = opts.formatSize;
		this.formatValue = opts.formatValue;

		const container = opts.container ?? el.parentElement;

		if (!container) {
			throw new Error('WindowSplitter: container not found');
		}

		this.$container = container;
	}

	get min(): number {
		return toNumber(this.el.getAttribute('aria-valuemin'), 0);
	}

	get max(): number {
		return toNumber(this.el.getAttribute('aria-valuemax'), 100);
	}

	get value(): number {
		return toNumber(this.el.getAttribute('aria-valuenow'), this.min);
	}

	get ratio(): number {
		const { min, max, value } = this;
		const span = max - min;

		return span > 0 ? (value - min) / span : 0;
	}

	get disabled(): boolean {
		return 'true' === this.el.getAttribute('aria-disabled');
	}

	get collapsed(): boolean {
		return this.value === this.min;
	}

	get vertical(): boolean {
		return 'vertical' === this.orientation;
	}

	init(): void {
		this.resolvePrimary();
		this.previousTouchAction = this.el.style.touchAction;
		this.el.style.touchAction = 'none';
		this.initEvents();
		this.sync();
	}

	destroy(): void {
		this.el.removeEventListener('keydown', this.handleKeydown);
		this.el.removeEventListener('pointerdown', this.handlePointerdown);
		this.el.removeEventListener('pointermove', this.handlePointermove);
		this.el.removeEventListener('pointerup', this.handlePointerup);
		this.el.removeEventListener('pointercancel', this.handlePointerup);
		this.el.removeEventListener('lostpointercapture', this.handlePointerup);
		this.el.removeEventListener('focus', this.handleFocus);
		this.el.removeEventListener('blur', this.handleBlur);
		this.el.classList.remove('is-focus', 'is-dragging');
		this.el.style.touchAction = this.previousTouchAction;

		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
	}

	/** Re-read ARIA / primary pane and apply layout. */
	sync(): void {
		this.resolvePrimary();
		this.el.classList.toggle('is-disabled', this.disabled);
		this.el.classList.toggle('is-collapsed', this.collapsed);
		this.el.setAttribute('aria-valuetext', this.formatValue(this.value));
		this.apply(this.value, false);
	}

	/**
	 * Set the splitter value (primary pane size).
	 * Writes `aria-valuenow`, positions the separator, updates the primary pane.
	 */
	setValue(next: number, trigger: boolean = true): boolean {
		if (this.disabled) {
			return false;
		}

		const previous = this.value;
		const value = clamp(Math.round(next), this.min, this.max);
		const changed = value !== previous || !this.el.hasAttribute('aria-valuenow');

		if (changed && !this.collapsed && value === this.min) {
			this.previousValue = previous;
		}

		this.el.setAttribute('aria-valuenow', String(value));
		this.el.setAttribute('aria-valuetext', this.formatValue(value));
		this.apply(value, trigger && changed);

		return changed;
	}

	/** Collapse the primary pane to `aria-valuemin` (remembers previous value). */
	collapse(trigger: boolean = true): boolean {
		if (this.disabled || this.collapsed) {
			return false;
		}

		this.previousValue = this.value;

		return this.setValue(this.min, trigger);
	}

	/** Restore the primary pane to its pre-collapse value (or midpoint). */
	restore(trigger: boolean = true): boolean {
		if (this.disabled || !this.collapsed) {
			return false;
		}

		const fallback = Math.round((this.min + this.max) / 2);
		const next = this.previousValue ?? fallback;

		this.previousValue = null;

		return this.setValue(next, trigger);
	}

	toggle(trigger: boolean = true): boolean {
		if (this.collapsed) {
			return this.restore(trigger);
		}

		return this.collapse(trigger);
	}

	private resolvePrimary(): void {
		const id = this.el.getAttribute('aria-controls');

		this.$primary = id ? document.getElementById(id) : null;
	}

	private initEvents(): void {
		this.el.addEventListener('keydown', this.handleKeydown);
		this.el.addEventListener('pointerdown', this.handlePointerdown);
		this.el.addEventListener('pointermove', this.handlePointermove);
		this.el.addEventListener('pointerup', this.handlePointerup);
		this.el.addEventListener('pointercancel', this.handlePointerup);
		this.el.addEventListener('lostpointercapture', this.handlePointerup);
		this.el.addEventListener('focus', this.handleFocus);
		this.el.addEventListener('blur', this.handleBlur);

		if ('undefined' !== typeof ResizeObserver) {
			this.resizeObserver = new ResizeObserver(() => this.apply(this.value, false));
			this.resizeObserver.observe(this.$container);
		}
	}

	private apply(value: number, trigger: boolean): void {
		const { min, max } = this;
		const span = Math.max(1, max - min);
		const ratio = (value - min) / span;
		const length = this.containerLength();
		const offset = Math.round(ratio * length);

		this.$container.style.setProperty('--windowsplitter-value', String(value));
		this.$container.style.setProperty('--windowsplitter-ratio', String(ratio));
		this.$container.style.setProperty('--windowsplitter-offset', `${offset}px`);

		if (this.vertical) {
			this.el.style.setProperty('transform', `translate3d(${offset}px, 0, 0)`);
		} else {
			this.el.style.setProperty('transform', `translate3d(0, ${offset}px, 0)`);
		}

		this.el.classList.toggle('is-collapsed', value === min);
		this.update(value, ratio, length, offset);
		this.emit(trigger, value, ratio);
	}

	private update(value: number, ratio: number, length: number, offset: number): void {
		if (!this.$primary || 'none' === this.mode) {
			return;
		}

		if ('clip' === this.mode) {
			const remaining = Math.max(0, length - offset);

			if (this.vertical) {
				this.$primary.style.clipPath = `inset(0px ${remaining}px 0px 0px)`;
			} else {
				this.$primary.style.clipPath = `inset(0px 0px ${remaining}px 0px)`;
			}

			return;
		}

		const size = this.formatSize({ value, ratio, offset, length });

		if (this.vertical) {
			this.$primary.style.width = size;
			this.$primary.style.flexBasis = size;
		} else {
			this.$primary.style.height = size;
			this.$primary.style.flexBasis = size;
		}
	}

	private containerLength(): number {
		const { width, height } = this.$container.getBoundingClientRect();

		return this.vertical ? width : height;
	}

	private pointerPosition(event: PointerEvent): number {
		const { left, top } = this.$container.getBoundingClientRect();

		return this.vertical ? event.clientX - left : event.clientY - top;
	}

	private valueFromPointer(event: PointerEvent): number {
		const length = this.containerLength();
		const { min, max } = this;
		const span = max - min;
		const position = this.pointerPosition(event) - this.grabOffset;
		const ratio = length > 0 ? position / length : 0;

		return clamp(Math.round(min + span * ratio), min, max);
	}

	private handlePointerdown = (event: PointerEvent): void => {
		if (this.disabled || 0 !== event.button) {
			return;
		}

		this.el.focus({ preventScroll: true });
		event.preventDefault();

		// Fixed splitter: toggle between collapsed and restored (APG).
		if (this.fixed) {
			this.toggle();

			return;
		}

		const length = this.containerLength();
		const currentOffset = this.ratio * length;

		this.grabOffset = this.pointerPosition(event) - currentOffset;
		this.isMoving = true;
		this.pointerId = event.pointerId;
		this.el.classList.add('is-dragging');
		this.el.setPointerCapture(event.pointerId);
	};

	private handlePointermove = (event: PointerEvent): void => {
		if (!this.isMoving || event.pointerId !== this.pointerId) {
			return;
		}

		this.setValue(this.valueFromPointer(event));
		event.preventDefault();
	};

	private handlePointerup = (event: PointerEvent): void => {
		if (event.pointerId !== this.pointerId && null !== this.pointerId) {
			return;
		}

		this.isMoving = false;
		this.pointerId = null;
		this.grabOffset = 0;
		this.el.classList.remove('is-dragging');

		if (this.el.hasPointerCapture?.(event.pointerId)) {
			this.el.releasePointerCapture(event.pointerId);
		}
	};

	private handleKeydown = (event: KeyboardEvent): void => {
		if (this.disabled) {
			return;
		}

		const { key, shiftKey } = event;
		const step = shiftKey ? this.page : this.step;
		const current = this.value;

		const move = (next: number) => {
			this.setValue(next);
			event.preventDefault();
		};

		const toggle = () => {
			this.toggle();
			event.preventDefault();
		};

		const decrease = () => move(current - step);
		const increase = () => move(current + step);

		const keyHandlers: Record<string, () => boolean | void> = {
			Enter: toggle,
			default: () => false,
		};

		if (!this.fixed) {
			keyHandlers.Home = () => move(this.min);
			keyHandlers.End = () => move(this.max);
			keyHandlers.PageUp = () => move(current + this.page);
			keyHandlers.PageDown = () => move(current - this.page);
			keyHandlers.ArrowLeft = decrease;
			keyHandlers.ArrowRight = increase;
			keyHandlers.ArrowUp = this.vertical ? increase : decrease;
			keyHandlers.ArrowDown = this.vertical ? decrease : increase;
		}

		(keyHandlers[key] || keyHandlers.default)();
	};

	private handleFocus = (): void => {
		this.el.classList.add('is-focus');
	};

	private handleBlur = (): void => {
		this.el.classList.remove('is-focus');
	};

	private emit(trigger: boolean, value: number, ratio: number): void {
		if (!trigger) {
			return;
		}

		const detail: Detail = {
			value,
			min: this.min,
			max: this.max,
			ratio,
			collapsed: value === this.min,
		};

		this.el.dispatchEvent(
			new CustomEvent('WindowSplitter.change', {
				bubbles: true,
				detail,
			}),
		);

		this.el.dispatchEvent(new Event('input', { bubbles: true }));
		this.el.dispatchEvent(new Event('change', { bubbles: true }));
	}
}
