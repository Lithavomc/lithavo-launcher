//#if MC == 12101
package lithavo.companion;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.components.PlainTextButton;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.network.chat.contents.TranslatableContents;

import java.util.ArrayList;
import java.util.List;

/**
 * Disposition Lithavo de l'écran titre : le bloc de boutons (y compris ceux ajoutés par d'autres mods dans ce
 * bloc) est aligné en colonne à gauche, sur un voile dégradé ; le logo et le message d'accueil suivent la
 * colonne. Les boutons gardent leur ordre, leur taille et leur action. En cas de doute, rien n'est modifié.
 */
public final class TitleLayout {
    public record Result(int colX, int realmsDx) {
    }

    private TitleLayout() {
    }

    /** Mods qui redessinent eux-mêmes l'écran titre : on les laisse faire. */
    private static final String[] OWN_TITLE_MODS = {"de/keksuccino/fancymenu/FancyMenu.class", "de/keksuccino/drippyloadingscreen/DrippyLoadingScreen.class"};

    public static Result apply(List<? extends GuiEventListener> children, int width, int height) {
        if (!Config.layoutLithavo() || width < 380 || height < 230) return null;
        for (String name : OWN_TITLE_MODS) if (TitleLayout.class.getClassLoader().getResource(name) != null) return null;
        int top = height / 4 + 48;
        int colX = Math.max(32, Math.round(width * 0.07f));
        int dx = colX - (width / 2 - 100);
        // Le bloc central (boutons, et icônes langue / accessibilité de part et d'autre de la dernière rangée)
        // glisse d'un seul tenant : les positions relatives du jeu sont conservées.
        List<AbstractWidget> block = new ArrayList<>();
        for (GuiEventListener l : children) {
            if (!(l instanceof AbstractWidget w) || l instanceof PlainTextButton) continue;
            int cx = w.getX() + w.getWidth() / 2;
            if (w.getY() < top - 4 || w.getY() > top + 160 || Math.abs(cx - width / 2) > 140) continue;
            block.add(w);
        }
        if (block.stream().noneMatch(w -> w.getWidth() > 20)) return null;
        int realmsDx = 0;
        for (AbstractWidget w : block) {
            w.setX(w.getX() + dx);
            if (w.getMessage().getContents() instanceof TranslatableContents t && "menu.online".equals(t.getKey())) realmsDx = dx;
        }
        return new Result(colX, realmsDx);
    }

    /** Voile sombre à gauche (dégradé horizontal), pour la lisibilité sur n'importe quel panorama. */
    public static void drawPanel(GuiGraphics g, int colX, int height, float fade) {
        int right = colX + 200 + Math.max(40, colX);
        int steps = 32;
        for (int i = 0; i < steps; i++) {
            int x0 = right * i / steps;
            int x1 = right * (i + 1) / steps;
            float t = (float) i / (steps - 1);
            int a = Math.round(150 * fade * (1 - t * t));
            if (a > 0) g.fill(x0, 0, x1, height, a << 24 | 0x05060a);
        }
    }
}
//#endif
