import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	publicDir: false,
	test: {
		environment: 'happy-dom',
	},
	build: {
		lib: {
			entry: resolve(__dirname, 'lib/index.ts'),
			fileName: 'windowsplitter',
			name: 'WindowSplitter',
			formats: ['es', 'umd'],
		},
		outDir: './dist',
		minify: true,
	},
});
