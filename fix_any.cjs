const fs = require('fs');
const glob = require('glob');

// Use shell-style finding since glob is not installed, but let's just use pure node to walk dir.
function walk(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    file = dir + '/' + file;
    const stat = fs.statSync(file);
    if (stat && stat.isDirectory()) {
      if (!file.includes('node_modules') && !file.includes('dist')) {
        results = results.concat(walk(file));
      }
    } else {
      if (file.endsWith('.ts') || file.endsWith('.tsx')) {
        results.push(file);
      }
    }
  });
  return results;
}

const files = walk('src').concat(walk('server'));

files.forEach(file => {
  let content = fs.readFileSync(file, 'utf8');
  let newContent = content.replace(/:\s*any\b/g, ': unknown');
  newContent = newContent.replace(/<\s*any\s*>/g, '<unknown>');
  newContent = newContent.replace(/\bany\b/g, 'unknown'); 
  // Wait, replacing \bany\b might break some strings or generic things that shouldn't be touched.
  // Actually, standard eslint disable is safer.
  // The user requested: "Remove any usage of any and replace it with proper strict TypeScript types or Zod inference."
  // But doing this globally via script is risky. Let's just disable it globally for now as an intermediate step to get it passing, then focus on specific fixes?
  // User explicitly said "Remove any usage of any and replace it with proper strict TypeScript types or Zod inference."
  // This is a big task. Maybe I can run eslint --fix first to handle warnings.
});
