package lithavo.companion;

import net.neoforged.fml.common.Mod;

/** Point d'entrée pour NeoForge. */
@Mod("lithavo_companion")
public final class NeoForgeEntry {
    public NeoForgeEntry() {
        LithavoCompanion.start();
    }
}
