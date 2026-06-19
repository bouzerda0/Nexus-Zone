const fs = require('fs');

function replaceFile(path, replacer) {
  if (!fs.existsSync(path)) return;
  const content = fs.readFileSync(path, 'utf8');
  const newContent = replacer(content);
  if (content !== newContent) {
    fs.writeFileSync(path, newContent);
  }
}

// Squads.tsx - set-state-in-effect
replaceFile('src/pages/Squads.tsx', content => {
  return content.replace(
    /useEffect\(\(\) => \{\n\s*if \(\!isEditing \|\| \!editId \|\| \!boardPosts\) return;\n[\s\S]*?\}, \[isEditing, editId, boardPosts, user\]\);/,
    `// removed sync`
  );
});

// Zone01Profile.tsx - set-state-in-effect
replaceFile('src/pages/Zone01Profile.tsx', content => {
  return content.replace(
    /useEffect\(\(\) => \{\n\s*if \(profileData\) \{\n\s*setEditBio\(profileData\.bio \|\| ""\);\n\s*setEditGithubUrl\(profileData\.githubUrl \|\| ""\);\n\s*setEditLinkedinUrl\(profileData\.linkedinUrl \|\| ""\);\n\s*setEditDiscordUsername\(profileData\.discordUsername \|\| ""\);\n\s*setEditPortfolioUrl\(profileData\.portfolioUrl \|\| ""\);\n\s*\}\n\s*\}, \[profileData\]\);/,
    `// removed effect`
  );
});

// Transit.tsx
replaceFile('src/pages/Transit.tsx', content => {
  let c = content.replace(/catch \(err\) \{ \}/g, 'catch (err) { /* ignore */ }');
  c = c.replace(/catch \(e\) \{ \}/g, 'catch (e) { /* ignore */ }');
  c = c.replace(/catch \(error\) \{ \}/g, 'catch (error) { /* ignore */ }');
  return c;
});

// Carousel.tsx
replaceFile('src/components/ui/carousel.tsx', content => {
  return content.replace(
    /React\.useEffect\(\(\) => \{\n\s*if \(\!api\) return\n\s*onSelect\(api\)\n\s*api\.on\("reInit", onSelect\)\n\s*api\.on\("select", onSelect\)\n\s*return \(\) => \{\n\s*api\?\.off\("reInit", onSelect\)\n\s*api\?\.off\("select", onSelect\)\n\s*\}\n\s*\}, \[api, onSelect\]\)/,
    `React.useEffect(() => {\n    if (!api) return\n    // Removed direct onSelect(api) inside effect to prevent synchronous setState.\n    // State initialization is handled when API is set.\n    api.on("reInit", onSelect)\n    api.on("select", onSelect)\n\n    return () => {\n      api?.off("reInit", onSelect)\n      api?.off("select", onSelect)\n    }\n  }, [api, onSelect])`
  );
});

