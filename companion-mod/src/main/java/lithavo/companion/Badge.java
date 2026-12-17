package lithavo.companion;

import net.minecraft.network.chat.Component;
//#if MC >= 12109
import net.minecraft.network.chat.FontDescription;
//#endif
//#if MC < 11900
import net.minecraft.network.chat.TextComponent;
//#endif
//#if MC >= 11600
import net.minecraft.network.chat.Style;
import net.minecraft.network.chat.TextColor;
//#endif
//#if MC >= 12111
import net.minecraft.resources.Identifier;
//#else
import net.minecraft.resources.ResourceLocation;
//#endif

import java.util.UUID;

/**
 * Badge Lithavo devant le pseudo des joueurs qui jouent avec Lithavo (liste des joueurs et au-dessus de la tête) : le
 * logo, ou celui de leur rôle (administrateur, partenaire, bêta-testeur).
 */
public final class Badge {
//#if MC >= 12111
    private static final FontDescription FONT = new FontDescription.Resource((Identifier) Platform.id("lithavo_companion:badge"));
//#elif MC >= 12109
    private static final FontDescription FONT = new FontDescription.Resource((ResourceLocation) Platform.id("lithavo_companion:badge"));
//#elif MC >= 11600
    private static final ResourceLocation FONT = (ResourceLocation) Platform.id("lithavo_companion:badge");
//#endif
    private static boolean broken;

    private Badge() {
    }

    public static Component decorate(UUID id, Component name) {
        if (broken || name == null || !CompanionPack.ready || !BadgeClient.has(id)) return name;
        try {
//#if MC < 11600
            // le logo est dans la police du jeu (voir CompanionPack)
            return new TextComponent(BadgeClient.glyph(id) + " ").append(name);
//#else
            // blanc : la couleur de l'équipe ne doit pas teinter le logo
            Style logo = Style.EMPTY.withFont(FONT).withColor(TextColor.fromRgb(0xFFFFFF));
//#if MC >= 11900
            return Component.empty().append(Component.literal(String.valueOf(BadgeClient.glyph(id))).withStyle(logo)).append(Component.literal(" ")).append(name);
//#else
            return new TextComponent("").append(new TextComponent(String.valueOf(BadgeClient.glyph(id))).withStyle(logo)).append(new TextComponent(" ")).append(name);
//#endif
//#endif
        } catch (Throwable t) {
            broken = true;
            LithavoCompanion.LOG.warn("[Lithavo] badge désactivé", t);
            return name;
        }
    }

//#if MC < 11600
    /** Pseudo au-dessus de la tête : un texte simple jusqu'à la 1.15. */
    public static String decorate(UUID id, String name) {
        return name != null && CompanionPack.ready && BadgeClient.has(id) ? "\u00a7f" + BadgeClient.glyph(id) + "\u00a7r " + name : name;
    }
//#endif
}
