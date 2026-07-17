import { afterEach, describe, expect, it, vi } from 'vitest';
import WindowSplitter from './WindowSplitter';

const createSplitter = (
	attrs: Record<string, string> = {},
	options: { primary?: boolean; orientation?: 'vertical' | 'horizontal' } = {},
) => {
	const container = document.createElement('div');

	Object.defineProperty(container, 'getBoundingClientRect', {
		value: () => ({
			left: 0,
			top: 0,
			right: 200,
			bottom: 100,
			width: 200,
			height: 100,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		}),
	});

	let primary: HTMLElement | null = null;

	if (false !== options.primary) {
		primary = document.createElement('div');
		primary.id = 'primary-pane';
		container.appendChild(primary);
	}

	const el = document.createElement('div');

	el.setAttribute('role', 'separator');
	el.setAttribute('tabindex', '0');
	el.setAttribute('aria-orientation', options.orientation ?? 'vertical');
	el.setAttribute('aria-valuemin', '0');
	el.setAttribute('aria-valuemax', '100');
	el.setAttribute('aria-valuenow', '50');
	el.setAttribute('aria-label', 'Primary pane');

	if (primary) {
		el.setAttribute('aria-controls', primary.id);
	}

	for (const [name, value] of Object.entries(attrs)) {
		el.setAttribute(name, value);
	}

	container.appendChild(el);
	document.body.appendChild(container);

	return { container, el, primary };
};

afterEach(() => {
	document.body.innerHTML = '';
});

describe('WindowSplitter', () => {
	it('reads getters from HTML', () => {
		const { el } = createSplitter({
			'aria-valuenow': '40',
			'aria-valuemin': '10',
			'aria-valuemax': '90',
			'aria-disabled': 'true',
		});
		const splitter = new WindowSplitter(el);

		splitter.init();

		expect(splitter.value).toBe(40);
		expect(splitter.min).toBe(10);
		expect(splitter.max).toBe(90);
		expect(splitter.disabled).toBe(true);
		expect(splitter.collapsed).toBe(false);
	});

	it('positions the separator from aria-valuenow on init', () => {
		const { el } = createSplitter({ 'aria-valuenow': '25' });
		const splitter = new WindowSplitter(el);

		splitter.init();

		expect(el.style.transform).toBe('translate3d(50px, 0, 0)');
		expect(splitter.$container.style.getPropertyValue('--windowsplitter-value')).toBe('25');
		expect(splitter.$container.style.getPropertyValue('--windowsplitter-ratio')).toBe('0.25');
	});

	it('setValue updates ARIA, layout and emits events', () => {
		const { el, primary } = createSplitter();
		const splitter = new WindowSplitter(el, { mode: 'resize' });
		const onChange = vi.fn();

		splitter.init();
		el.addEventListener('WindowSplitter.change', onChange);

		expect(splitter.setValue(75)).toBe(true);
		expect(el.getAttribute('aria-valuenow')).toBe('75');
		expect(el.getAttribute('aria-valuetext')).toBe('75');
		expect(el.style.transform).toBe('translate3d(150px, 0, 0)');
		expect(primary?.style.width).toBe('75%');
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(onChange.mock.calls[0][0].detail).toMatchObject({
			value: 75,
			ratio: 0.75,
			collapsed: false,
		});
	});

	it('sync mirrors aria-valuenow onto aria-valuetext', () => {
		const { el } = createSplitter({ 'aria-valuenow': '40' });
		const splitter = new WindowSplitter(el);

		splitter.init();

		expect(el.getAttribute('aria-valuetext')).toBe('40');

		el.setAttribute('aria-valuenow', '15');
		splitter.sync();

		expect(el.getAttribute('aria-valuetext')).toBe('15');
	});

	it('does not emit when value is unchanged', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el);
		const onChange = vi.fn();

		splitter.init();
		el.addEventListener('WindowSplitter.change', onChange);

		expect(splitter.setValue(50)).toBe(false);
		expect(onChange).not.toHaveBeenCalled();
	});

	it('clip mode updates clip-path on the primary pane', () => {
		const { el, primary } = createSplitter();
		const splitter = new WindowSplitter(el, { mode: 'clip' });

		splitter.init();
		splitter.setValue(50, false);

		expect(primary?.style.clipPath).toBe('inset(0px 100px 0px 0px)');
	});

	it('collapse and restore remember the previous value', () => {
		const { el } = createSplitter({ 'aria-valuenow': '60' });
		const splitter = new WindowSplitter(el);

		splitter.init();

		expect(splitter.collapse()).toBe(true);
		expect(el.getAttribute('aria-valuenow')).toBe('0');
		expect(splitter.collapsed).toBe(true);
		expect(el.classList.contains('is-collapsed')).toBe(true);

		expect(splitter.restore()).toBe(true);
		expect(el.getAttribute('aria-valuenow')).toBe('60');
		expect(splitter.collapsed).toBe(false);
	});

	it('Enter toggles collapse', () => {
		const { el } = createSplitter({ 'aria-valuenow': '40' });
		const splitter = new WindowSplitter(el);

		splitter.init();

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('0');

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('40');
	});

	it('arrow keys move a vertical splitter', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el, { step: 5 });

		splitter.init();

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('45');

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('50');

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('0');

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('100');
	});

	it('fixed mode ignores arrow keys but keeps Enter', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el, { fixed: true });

		splitter.init();

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('50');

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('0');
	});

	it('fixed mode toggles on pointerdown instead of dragging', () => {
		const { el } = createSplitter({ 'aria-valuenow': '40' });
		const splitter = new WindowSplitter(el, { fixed: true });

		splitter.init();

		el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('0');

		el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('40');
	});

	it('sets touch-action none on init and restores on destroy', () => {
		const { el } = createSplitter();
		const splitter = new WindowSplitter(el);

		el.style.touchAction = 'pan-y';
		splitter.init();

		expect(el.style.touchAction).toBe('none');

		splitter.destroy();

		expect(el.style.touchAction).toBe('pan-y');
	});

	it('pointer drag keeps value stable when grabbing away from the center', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el);

		splitter.init();

		// Touch the handle 20px to the right of the separator position (100px at 50%).
		el.dispatchEvent(
			new PointerEvent('pointerdown', {
				button: 0,
				clientX: 120,
				clientY: 50,
				pointerId: 1,
				bubbles: true,
			}),
		);

		expect(el.getAttribute('aria-valuenow')).toBe('50');

		el.dispatchEvent(
			new PointerEvent('pointermove', {
				button: 0,
				clientX: 140,
				clientY: 50,
				pointerId: 1,
				bubbles: true,
			}),
		);

		// Moved +20px with a 20px grab offset → still +20px from original = 60%.
		expect(el.getAttribute('aria-valuenow')).toBe('60');
	});

	it('ignores interaction when disabled', () => {
		const { el } = createSplitter({
			'aria-valuenow': '50',
			'aria-disabled': 'true',
		});
		const splitter = new WindowSplitter(el);

		splitter.init();

		expect(splitter.setValue(80)).toBe(false);
		expect(el.getAttribute('aria-valuenow')).toBe('50');
		expect(el.classList.contains('is-disabled')).toBe(true);
	});

	it('destroy removes listeners', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el);

		splitter.init();
		splitter.destroy();

		el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		expect(el.getAttribute('aria-valuenow')).toBe('50');
	});

	it('formatSize customizes the CSS size on the primary pane', () => {
		const { el, primary } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el, {
			mode: 'resize',
			formatSize: ({ offset }) => `${offset}px`,
		});

		splitter.init();

		expect(primary?.style.width).toBe('100px');
	});

	it('formatValue customizes aria-valuetext', () => {
		const { el } = createSplitter({ 'aria-valuenow': '50' });
		const splitter = new WindowSplitter(el, {
			formatValue: value => `${value} %`,
		});

		splitter.init();

		expect(el.getAttribute('aria-valuetext')).toBe('50 %');

		splitter.setValue(25, false);
		expect(el.getAttribute('aria-valuetext')).toBe('25 %');
	});
});
