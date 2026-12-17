package lithavo.companion;

import net.fabricmc.api.ClientModInitializer;

/** Point d'entrée pour Fabric et Quilt. */
public final class FabricEntry implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        LithavoCompanion.start();
    }
}
