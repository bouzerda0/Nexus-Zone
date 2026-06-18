const fs = require('fs');
let code = fs.readFileSync('src/pages/Admin.tsx', 'utf8');
code = code.split('\\${').join('${');
fs.writeFileSync('src/pages/Admin.tsx', code);
