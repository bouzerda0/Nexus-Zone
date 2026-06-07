import React from 'react';
import { renderToString } from 'react-dom/server';
import Admin from './src/pages/Admin';

try {
  const str = renderToString(<Admin />);
  console.log("Render successful, length:", str.length);
} catch (e) {
  console.error("Render failed:", e);
}
