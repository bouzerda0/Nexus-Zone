import fs from 'fs';
import path from 'path';

const filesToFix = [
  'api/boot.ts', 'api/context.ts', 'api/auth-router.ts', 'api/middleware.ts', 'db/relations.ts'
];

filesToFix.forEach(file => {
  if (fs.existsSync(file)) {
    let content = fs.readFileSync(file, 'utf8');
    
    // 1. إصلاح الـ Extensions
    content = content.replace(/from "(\..\/)+lib\/vite"/g, 'from "$1lib/vite.js"');
    content = content.replace(/from "\.\/schema"/g, 'from "./schema.js"');
    
    // 2. إصلاح الـ Aliases
    // تحويل @db/.. إلى ../../db/.. (بافتراض أن الملفات فـ api/)
    content = content.replace(/@db\/schema/g, '../../db/schema.js');
    content = content.replace(/@db\/relations/g, '../../db/relations.js');
    content = content.replace(/@contracts\/constants/g, '../../contracts/constants.js');

    fs.writeFileSync(file, content);
    console.log(`Fixed: ${file}`);
  }
});