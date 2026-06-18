const fs = require('fs');
const path = require('path');

const files = [
  'src/components/Forum/EventCard.tsx',
  'src/components/Forum/PostCard.tsx',
  'src/components/Header.tsx',
  'src/pages/Eats.tsx',
  'src/pages/Habitat.tsx',
  'src/pages/Hub.tsx',
  'src/pages/SpiritArena.tsx',
  'src/pages/Transit.tsx',
  'src/pages/TransitRideDetail.tsx',
  'src/pages/Zone01Profile.tsx',
  'src/hooks/useAuth.ts',
  'src/pages/Admin.tsx',
  'src/pages/Squads.tsx',
  'src/lib/api-client.ts',
  'server/routers/zone01.ts'
];

for (const file of files) {
  const filePath = path.join(__dirname, file);
  if (fs.existsSync(filePath)) {
    let content = fs.readFileSync(filePath, 'utf8');
    let original = content;

    content = content.replace(/: unknown/g, ': any');
    content = content.replace(/as unknown/g, 'as any');
    content = content.replace(/error: unknown/g, 'error: any');

    if (file.includes('Admin.tsx')) {
      content = content.replace(/render\?: \(row: T\) => React\.ReactNode/g, 'render?: (row: any) => React.ReactNode');
      content = content.replace(/const itemVariants = \{/g, 'import { Variants } from "framer-motion";\nconst itemVariants: Variants = {');
    }

    if (file.includes('Squads.tsx')) {
      if (!content.includes('useState')) {
         content = content.replace(/import React from "react";/, 'import React, { useState, useEffect } from "react";');
      }
    }

    if (content !== original) {
      fs.writeFileSync(filePath, content);
      console.log('Fixed', file);
    }
  }
}
