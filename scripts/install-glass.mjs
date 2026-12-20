import { mkdir, writeFile } from "node:fs/promises";
const dependencies = {};
const seen = new Set();
async function install(url) {
  if (seen.has(url)) return;
  seen.add(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const registry = await res.json();
  for (const dep of registry.dependencies ?? []) dependencies[dep] = true;
  for (const dep of registry.registryDependencies ?? [])
    if (dep.startsWith("https:")) await install(dep);
  for (const file of registry.files ?? []) {
    const relative = file.path.replace(/^.*?components\/liquid-glass\//, "");
    if (!relative.endsWith(".ts") && !relative.endsWith(".tsx")) continue;
    const path = `src/components/liquid-glass/${relative}`;
    await mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await writeFile(path, file.content);
    console.log(path);
  }
}
await install("https://liquidglass.onemorethink.dev/r/liquid-glass.json");
console.log("DEPENDENCIES", Object.keys(dependencies).join(" "));
