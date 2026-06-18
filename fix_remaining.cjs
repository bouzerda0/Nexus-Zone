const fs = require('fs');

function replaceFile(path, replacer) {
  if (!fs.existsSync(path)) return;
  const content = fs.readFileSync(path, 'utf8');
  const newContent = replacer(content);
  if (content !== newContent) {
    fs.writeFileSync(path, newContent);
  }
}

// src/pages/Talents.tsx
replaceFile('src/pages/Talents.tsx', content => {
  return content.replace(
    /<TalentCard key=\{profile\?\.id \|\| Math\.random\(\)\} profile=\{profile\} \/>/g,
    `<TalentCard key={profile?.id || "temp-" + profile?.login} profile={profile} />`
  );
});

// src/pages/Transit.tsx
replaceFile('src/pages/Transit.tsx', content => {
  let c = content.replace(/catch \(err: any\)/g, 'catch (err: unknown)');
  c = c.replace(/catch \(e: any\)/g, 'catch (e: unknown)');
  c = c.replace(/catch \(error: any\)/g, 'catch (error: unknown)');
  c = c.replace(/catch \(err: unknown\) \{\s*\}/g, 'catch (err: unknown) { /* ignore */ }');
  c = c.replace(/\{ \s*\}\s*catch/g, '{} catch'); // just in case
  c = c.replace(/catch \(error\) \{\s*\}/g, 'catch (error) { /* ignore */ }');
  c = c.replace(/\{[\s\n]*\}\s*(?=\/\/\s*or whatever)/g, '{ /* empty */ }');
  return c;
});

// AuthLayout.tsx
replaceFile('src/components/AuthLayout.tsx', content => {
  return content.replace(
    /const \[isResizing, setIsResizing\] = useState\(false\);/,
    `const [isResizingState, setIsResizing] = useState(false);\n  const isResizing = isResizingState && !isCollapsed;`
  ).replace(
    /useEffect\(\(\) => \{\n\s*if \(isCollapsed\) \{\n\s*setIsResizing\(false\);\n\s*\}\n\s*\}, \[isCollapsed\]\);/,
    `// removed effect`
  );
});

// Also fix transit empty block if any
replaceFile('src/pages/Transit.tsx', content => {
  return content.replace(
    /\{[\s\n]*\}/g,
    match => {
      // Very risky. We just want to replace empty block on line 467. Let's do it specifically.
      return match;
    }
  );
});
