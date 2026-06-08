import fs from 'fs';

const filesToFix = [
  'api/boot.ts', 'api/context.ts', 'api/auth-router.ts', 'api/middleware.ts', 
  'api/routers/admin.ts', 'api/routers/notifications.ts', 'api/routers/talents.ts', 
  'api/routers/hub.ts', 'api/routers/eats.ts', 'api/queries/connection.ts'
];

filesToFix.forEach(file => {
  if (fs.existsSync(file)) {
    let content = fs.readFileSync(file, 'utf8');
    
    content = content.replace(/..\/..\/db/g, '../db');
    content = content.replace(/..\/..\/contracts/g, '../contracts');

    fs.writeFileSync(file, content);
    console.log(`Fixed paths in: ${file}`);
  }
});