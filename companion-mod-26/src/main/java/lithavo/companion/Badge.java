package lithavo.companion;

import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.FontDescription;
import net.minecraft.network.chat.Style;
import net.minecraft.resources.Identifier;

import java.util.UUID;

/** Badge Lithavo devant le pseudo des joueurs qui jouent avec Lithavo (liste des joueurs et au-dessus de la tête). */
public final class Badge {
    private static final FontDescription FONT = new FontDescription.Resource(Identifier.fromNamespaceAndPath("lithavo_companion", "badge"));
    private static boolean broken;

    private Badge() {
    }

    public static Component decorate(UUID id, Component name) {
        if (broken || name == null || !CompanionPack.ready || !BadgeClient.has(id)) return name;
        try {
            // blanc : la couleur de l'équipe ne doit pas teinter le logo
            return Component.empty().append(Component.literal(String.valueOf(BadgeClient.glyph(id))).withStyle(Style.EMPTY.withFont(FONT).withColor(0xFFFFFF))).append(Component.literal(" ")).append(name);
        } catch (Throwable t) {
            broken = true;
            LithavoCompanion.LOG.warn("[Lithavo] badge désactivé", t);
            return name;
        }
    }
}
