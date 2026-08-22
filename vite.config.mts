import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';


export default defineConfig({
  optimizeDeps: {
    exclude: ['camoufox-js'],
  },
  plugins: [
    
    dts({
      rollupTypes: true,
      tsconfigPath: './tsconfig.json',
    }),
  ],
  build: {
    outDir: 'lib',
    emptyOutDir: false,
    sourcemap: false,
    lib: {
      entry: './src/index.ts',
      name: '$utils',
      fileName: (format) => `index.${format === 'es' ? 'esm' : (format === 'cjs' ? 'cjs' : format === 'iife' ? 'min' : format)}.js`,
      formats: ['es', 'cjs'],
    },
    rollupOptions: {
      external: ['playwright', 'camoufox-js'],
      output: {
        globals: {
          vue: 'Vue',
          react: 'React',
          'react-dom': 'ReactDOM',
          svelte: 'Svelte',
          'solid-js': 'Solid',
        }
      }
    }
  }
});