package lithavo.companion;

import com.google.gson.JsonObject;
import net.minecraft.network.chat.Component;
import net.minecraft.server.packs.PackLocationInfo;
import net.minecraft.server.packs.PackResources;
import net.minecraft.server.packs.PathPackResources;
import net.minecraft.server.packs.repository.PackSource;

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

    public static List<PackResources> add(List<PackResources> packs) {
        try {
            JsonObject cfg = Config.get();
            if (!cfg.has("pack")) return packs;
            Path dir = Paths.get(cfg.get("pack").getAsString());
            if (!Files.isDirectory(dir)) return packs;
            List<PackResources> all = new ArrayList<>(packs);
            all.add(new PathPackResources(new PackLocationInfo("lithavo_look", Component.literal("Lithavo"), PackSource.BUILT_IN, Optional.empty()), dir));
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
