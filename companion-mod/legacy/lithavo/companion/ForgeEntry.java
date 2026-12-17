package lithavo.companion;

import net.minecraftforge.common.MinecraftForge;
//#if MC >= 10800
import net.minecraftforge.fml.common.Mod;
import net.minecraftforge.fml.common.event.FMLInitializationEvent;
//#else
import cpw.mods.fml.common.FMLCommonHandler;
import cpw.mods.fml.common.Mod;
import cpw.mods.fml.common.event.FMLInitializationEvent;
//#endif

/** Point d'entrée pour Forge, de la 1.7.10 à la 1.12.2. Sans effet sur les serveurs (acceptableRemoteVersions). */
//#if MC >= 10800
@Mod(modid = "lithavo_companion", name = "Lithavo Companion", version = "@VERSION@", clientSideOnly = true, acceptableRemoteVersions = "*")
//#else
@Mod(modid = "lithavo_companion", name = "Lithavo Companion", version = "@VERSION@", acceptableRemoteVersions = "*")
//#endif
public final class ForgeEntry {
    @Mod.EventHandler
    public void init(FMLInitializationEvent e) {
        LithavoCompanion.start();
        Hooks hooks = new Hooks();
        MinecraftForge.EVENT_BUS.register(hooks);
//#if MC < 10800
        FMLCommonHandler.instance().bus().register(hooks);
//#endif
    }
}
