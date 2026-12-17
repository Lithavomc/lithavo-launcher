package lithavo.companion;

import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.util.ResourceLocation;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.File;
import java.util.HashSet;
import java.util.Set;

/**
 * Images préparées par le launcher (textures des cosmétiques et logo du badge), lues directement dans son dossier : une
 * tenue peut y arriver en cours de partie.
 */
final class Textures {
    static final ResourceLocation BADGE = new ResourceLocation("lithavo_companion", "textures/font/badge.png");
    private static final Set<String> loaded = new HashSet<>();
    private static boolean warned;

    private Textures() {
    }

    /** À appeler pendant le rendu. Faux si l'image manque. */
    static boolean load(ResourceLocation id) {
        String key = id.toString();
        if (loaded.contains(key)) return true;
        try {
            if (!Config.get().has("pack")) return false;
            int colon = key.indexOf(':');
            BufferedImage img = ImageIO.read(new File(Config.get().get("pack").getAsString(), "assets/" + key.substring(0, colon) + "/" + key.substring(colon + 1)));
            Platform.mc().func_110434_K().func_110579_a(id, new DynamicTexture(img)); // getTextureManager().loadTexture
            loaded.add(key);
            return true;
        } catch (Throwable t) {
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] texture indisponible : " + key, t);
            warned = true;
            return false;
        }
    }

    static void bind(ResourceLocation id) {
        Platform.mc().func_110434_K().func_110577_a(id); // bindTexture
    }
}
