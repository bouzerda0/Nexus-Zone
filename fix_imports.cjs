import fs from 'fs';
import path from 'path';

function processDirectory(directory) {
  const files = fs.readdirSync(directory);
  
  for (const file of files) {
    const fullPath = path.join(directory, file);
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      processDirectory(fullPath);
    } else if (stat.isFile() && fullPath.endsWith('.ts')) {
      let content = fs.readFileSync(fullPath, 'utf8');
      
      // Replace from "../middleware" to from "../middleware.js"
      content = content.replace(/from\s+["'](\.\.?\/[^"']+)["']/g, (match, p1) => {
        if (!p1.endsWith('.js')) {
          return `from "${p1}.js"`;
        }
        return match;
      });

      fs.writeFileSync(fullPath, content);
    }
  }
}

processDirectory('./api');
console.log('Done replacing imports');
