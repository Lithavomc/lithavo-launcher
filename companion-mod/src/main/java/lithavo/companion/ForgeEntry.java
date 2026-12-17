package lithavo.companion;

import net.minecraftforge.fml.common.Mod;

/** Point d'entrée pour Forge. */
@Mod("lithavo_companion")
public final class ForgeEntry {
    public ForgeEntry() {
        LithavoCompanion.start();
    }
}
