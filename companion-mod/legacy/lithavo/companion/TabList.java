//#if MC >= 10800
package lithavo.companion;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiIngame;
import net.minecraft.client.gui.GuiPlayerTabOverlay;
import net.minecraft.client.network.NetworkPlayerInfo;
import org.lwjgl.opengl.GL11;

import java.lang.reflect.Field;

/** Liste des joueurs (touche Tab) avec le badge Lithavo devant les pseudos. */
final class TabList extends GuiPlayerTabOverlay {
    private TabList(Minecraft mc, GuiIngame gui) {
        super(mc, gui);
    }

    static void install() throws ReflectiveOperationException {
        GuiIngame gui = Platform.mc().field_71456_v;
        Field f = Models.field(gui.getClass(), "field_175196_v"); // overlayPlayerList
        // liste remplacée par un autre mod : elle est laissée telle quelle
        if (f.get(gui).getClass() == GuiPlayerTabOverlay.class) f.set(gui, new TabList(Platform.mc(), gui));
    }

    private static boolean badge(NetworkPlayerInfo p) {
        return BadgeClient.has(p.func_178845_a().getId()) && Textures.load(Textures.BADGE);
    }

    /** getPlayerName : trois espaces laissent la place du logo */
    @Override
    public String func_175243_a(NetworkPlayerInfo p) {
        String name = super.func_175243_a(p);
        return badge(p) ? "   " + name : name;
    }

    /** drawPing : appelé pour chaque ligne, avec la position de son pseudo */
    @Override
    protected void func_175245_a(int width, int x, int y, NetworkPlayerInfo p) {
        super.func_175245_a(width, x, y, p);
        if (!badge(p)) return;
        Minecraft mc = Platform.mc();
        // têtes des joueurs : 9 pixels de plus avant le pseudo (partie en solo, ou connexion chiffrée)
        boolean heads = mc.func_71387_A() || mc.func_147114_u().func_147298_b().func_179292_f(); // isIntegratedServerRunning, getNetworkManager().isEncrypted
        int left = x + (heads ? 9 : 0);
        Textures.bind(Textures.BADGE);
        GL11.glColor4f(1f, 1f, 1f, 1f);
        Hooks.badgeQuad(p.func_178845_a().getId(), left + 1, y - 0.5f, left + 10, y + 8.5f);
    }
}
//#endif
