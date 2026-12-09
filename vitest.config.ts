import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Server tests run in Node; UI tests opt into jsdom with a @vitest-environment comment.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['server/**/*.test.js', 'src/**/*.test.{ts,tsx}'],
  },
});
