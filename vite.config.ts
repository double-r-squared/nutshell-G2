import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import appJson from './app.json'

// `__APP_VERSION__` is replaced at build time with the version string from
// app.json so the bug-report dialog can show "Phone: v0.15.0" without
// having to read a JSON manifest at runtime. Declared in src/vite-env.d.ts.
export default defineConfig({
	plugins: [react(), tailwindcss()],
	define: {
		__APP_VERSION__: JSON.stringify(appJson.version),
	},
})
