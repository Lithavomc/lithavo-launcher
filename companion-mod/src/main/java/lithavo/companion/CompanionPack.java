package lithavo.companion;

import com.google.gson.JsonObject;
//#if MC >= 12005
import net.minecraft.network.chat.Component;
import net.minecraft.server.packs.PackLocationInfo;
import net.minecraft.server.packs.repository.PackSource;
//#endif
//#if MC < 11600
import net.minecraft.server.packs.FolderResourcePack;
import net.minecraft.server.packs.Pack;
//#elif MC < 11903
import net.minecraft.server.packs.FolderPackResources;
//#endif
//#if MC >= 11600
import net.minecraft.server.packs.PackResources;
//#endif
//#if MC >= 11903
import net.minecraft.server.packs.PathPackResources;
//#endif

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Dossier de ressources préparé par le launcher (police du badge et textures des cosmétiques), ajouté à celles du client.
 * Les textures sont lues à leur premier affichage : une tenue peut y arriver en cours de partie.
 */
public final class CompanionPack {
    static boolean ready;
    private static boolean warned;

    private CompanionPack() {
    }

//#if MC < 11600
    public static List<Pack> add(List<Pack> packs) {
//#else
    public static List<PackResources> add(List<PackResources> packs) {
//#endif
        try {
            JsonObject cfg = Config.get();
            if (!cfg.has("pack")) return packs;
            Path dir = Paths.get(cfg.get("pack").getAsString());
            if (!Files.isDirectory(dir)) return packs;
//#if MC < 11600
            List<Pack> all = new ArrayList<>(packs);
            all.add(new FolderResourcePack(dir.toFile()));
            // une seule police possible jusqu'à la 1.15 : le logo du badge est ajouté à celle du jeu
            all.add(new FolderResourcePack(dir.resolveSibling("pack-police").toFile()));
//#else
            List<PackResources> all = new ArrayList<>(packs);
//#endif
//#if MC >= 12005
            all.add(new PathPackResources(new PackLocationInfo("lithavo_look", Component.literal("Lithavo"), PackSource.BUILT_IN, Optional.empty()), dir));
//#elif MC >= 11903
            all.add(new PathPackResources("lithavo_look", dir, true));
//#elif MC >= 11600
            all.add(new FolderPackResources(dir.toFile()));
//#endif
            ready = true;
            return all;
        } catch (Throwable t) {
            // ni police ni textures, donc ni badge ni tenues, mais le jeu démarre
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] ressources du badge et des cosmétiques indisponibles", t);
            warned = true;
            return packs;
        }
    }
}
