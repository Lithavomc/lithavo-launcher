// Versions du jeu pour lesquelles Forge et NeoForge existent (inutile de fabriquer un jar ailleurs).
export async function loadForgeVersions() {
  const forge = await (await fetch('https://files.minecraftforge.net/net/minecraftforge/forge/maven-metadata.json')).json();
  const neo = await (await fetch('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge')).json();
  const toMc = (v) => {
    const [a, b] = v.split(/[.-]/).map(Number);
    return b === 0 ? `1.${a}` : `1.${a}.${b}`;
  };
  return { forge: new Set(Object.keys(forge)), neoforge: new Set(neo.versions.map(toMc)) };
}
