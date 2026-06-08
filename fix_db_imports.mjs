import fs from 'fs';
import path from 'path';

function replaceInFileRegex(filePath, replacements) {
  if (fs.existsSync(filePath)) {
    let content = fs.readFileSync(filePath, 'utf8');
    let modified = false;

    for (const { searchRegex, replace } of replacements) {
      if (searchRegex.test(content)) {
        content = content.replace(searchRegex, replace);
        modified = true;
      }
    }

    if (modified) {
      fs.writeFileSync(filePath, content);
      console.log(`Updated ${filePath}`);
    }
  }
}

// 1. Update router files
const routerFiles = [
  'transit.ts',
  'habitat.ts',
  'forum.ts',
  'spirit.ts',
  'zone01.ts',
  'hub.ts',
  'admin.ts',
  'notifications.ts',
  'talents.ts',
  'eats.ts'
];

for (const file of routerFiles) {
  const fullPath = path.join('./api/routers', file);
  replaceInFileRegex(fullPath, [
    { searchRegex: /from\s+["']@db\/schema(\.js)?["']/g, replace: 'from "../../db/schema.js"' },
    { searchRegex: /from\s+["']@db\/relations(\.js)?["']/g, replace: 'from "../../db/relations.js"' }
  ]);
}

// 2. Update connection.ts
replaceInFileRegex('./api/queries/connection.ts', [
  { searchRegex: /from\s+["']@db\/schema(\.js)?["']/g, replace: 'from "../db/schema.js"' },
  { searchRegex: /from\s+["']@db\/relations(\.js)?["']/g, replace: 'from "../db/relations.js"' }
]);

console.log('Finished updating @db imports.');
