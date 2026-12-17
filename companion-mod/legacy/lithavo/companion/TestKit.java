package lithavo.companion;

import com.mojang.authlib.GameProfile;
import net.minecraft.client.Minecraft;
import net.minecraft.client.entity.EntityOtherPlayerMP;
import net.minecraft.client.gui.GuiIngameMenu;
import net.minecraft.client.gui.GuiMainMenu;
import net.minecraft.client.gui.GuiScreen;
import net.minecraft.client.gui.GuiYesNo;
import net.minecraft.client.gui.inventory.GuiInventory;
import net.minecraft.client.settings.KeyBinding;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.init.Items;
import net.minecraft.item.ItemStack;
import net.minecraft.util.ScreenShotHelper;
//#if MC >= 10900
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.inventory.EntityEquipmentSlot;
import net.minecraft.network.datasync.DataParameter;
//#endif
//#if MC >= 10800
import net.minecraft.client.network.NetworkPlayerInfo;
//#else
import net.minecraft.client.gui.GuiPlayerInfo;
//#endif
import org.lwjgl.opengl.Display;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;

/** Gestes des auto-tests (voir SelfTest et Tests) pour les versions 1.7.10 à 1.12.2. Jamais utilisé en dehors d'eux. */
final class TestKit {
    private static final String WORLD = "lithavo-essai";

    private TestKit() {
    }

    private static Minecraft mc() {
        return Platform.mc();
    }

    /** LWJGL 2 ne sait pas cacher sa fenêtre : elle est déplacée hors de l'écran. */
    static void hideWindow() {
        Display.setLocation(-4000, -4000);
    }

    static boolean titleShown() {
        return mc().field_71462_r instanceof GuiMainMenu;
    }

    static void openWorld() {
        mc().func_71371_a(WORLD, WORLD, null); // launchIntegratedServer
    }

    /** Forge demande confirmation pour un monde enregistré sans lui. */
    static void confirm() throws ReflectiveOperationException {
        GuiScreen s = mc().field_71462_r;
        if (!(s instanceof GuiYesNo)) return;
        Tests.log("confirmation");
        Field f = Models.field(s.getClass(), "field_146355_a"); // parentScreen
        Method m = f.getType().getMethod("func_73878_a", boolean.class, int.class); // confirmClicked
        m.invoke(f.get(s), true, 0);
    }

    static void quit() {
        mc().func_71400_g(); // shutdown
    }

    static void pauseScreen() {
        mc().func_147108_a(new GuiIngameMenu());
    }

    static void closeScreen() {
        mc().func_147108_a(null);
    }

    static void openInventory() {
        mc().func_147108_a(new GuiInventory(Platform.me()));
    }

    static boolean wheelOpen() {
        return mc().field_71462_r instanceof EmoteWheelScreen;
    }

    static void hideHud(boolean hidden) {
        mc().field_71474_y.field_74319_N = hidden; // hideGUI
    }

    static void lookAhead() {
        Platform.me().field_70125_A = 0f; // rotationPitch
    }

    static void walk(boolean down) {
        press(mc().field_71474_y.field_74351_w, down);
    }

    static void playerList(boolean down) {
        press(mc().field_71474_y.field_74321_H, down);
    }

    private static void press(KeyBinding k, boolean down) {
        KeyBinding.func_74510_a(k.func_151463_i(), down); // setKeyBindState, getKeyCode
    }

    static void pressEmoteKey(boolean down) {
        GuiScreen s = mc().field_71462_r;
        if (s instanceof EmoteWheelScreen) ((EmoteWheelScreen) s).key(Emotes.key(), down);
        else Emotes.onKey(down, down, false);
    }

    static void shot(String file, Consumer<String> done) {
        Minecraft mc = mc();
        done.accept(ScreenShotHelper.func_148259_a(mc.field_71412_D, file, mc.field_71443_c, mc.field_71440_d, mc.func_147110_a()).func_150260_c()); // saveScreenshot, getUnformattedText
    }

    // ------------------------------------------------------------------ faux joueurs

    @SuppressWarnings({"unchecked", "rawtypes"})
    static void addPlayers() {
        EntityPlayer me = Platform.me();
        double side = -1.1;
        try {
            for (UUID id : new UUID[] {Tests.KNOWN, Tests.UNKNOWN}) {
                String name = id == Tests.KNOWN ? "Lina" : "Robin_07";
//#if MC >= 10710
                GameProfile profile = new GameProfile(id, name);
//#else
                GameProfile profile = new GameProfile(id.toString(), name);
//#endif
                Object net = mc().func_147114_u();
//#if MC >= 10800
                ((Map) Models.field(net.getClass(), "field_147310_i").get(net)).put(id, new NetworkPlayerInfo(profile)); // playerInfoMap
//#else
                GuiPlayerInfo info = new GuiPlayerInfo(profile.getName());
                ((Map) Models.field(net.getClass(), "field_147310_i").get(net)).put(profile.getName(), info);
                ((java.util.List) Models.field(net.getClass(), "field_147303_b").get(net)).add(info); // playerInfoList
//#endif
                EntityOtherPlayerMP p = new EntityOtherPlayerMP(mc().field_71441_e, profile);
                // tous les éléments d'apparence sont affichés (cape comprise)
//#if MC >= 10900
                p.func_184212_Q().func_187227_b((DataParameter<Byte>) Models.field(EntityPlayer.class, "field_184827_bp").get(null), (byte) 127); // PLAYER_MODEL_FLAG
//#elif MC >= 10800
                p.func_70096_w().func_75692_b(10, (byte) 127);
//#endif
                double yaw = Math.toRadians(me.field_70177_z);
                place(p, me.field_70165_t - Math.sin(yaw) * 2.7 + Math.cos(yaw) * side, feet(me), me.field_70161_v + Math.cos(yaw) * 2.7 + Math.sin(yaw) * side, me.field_70177_z + 180f);
                mc().field_71441_e.func_73027_a(id == Tests.KNOWN ? 900001 : 900002, p); // addEntityToWorld
                side = 1.1;
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Hauteur des pieds : en 1.7.10, posY est celle des yeux pour le joueur local. */
    private static double feet(EntityPlayer p) {
//#if MC >= 10800
        return p.field_70163_u;
//#else
        return p.field_70121_D.field_72338_b; // boundingBox.minY
//#endif
    }

    private static void place(EntityPlayer p, double x, double y, double z, float yaw) {
        p.func_70080_a(x, y, z, yaw, 0f); // setPositionAndRotation
        p.field_70142_S = p.field_70169_q = x; // lastTickPos, prevPos
        p.field_70137_T = p.field_70167_r = p.field_70163_u;
        p.field_70136_U = p.field_70166_s = z;
        p.field_70177_z = p.field_70126_B = yaw;
        p.field_70761_aq = p.field_70760_ar = p.field_70759_as = p.field_70758_at = yaw;
        // cape au repos : sa position suit celle du joueur
        p.field_71091_bM = p.field_71094_bP = x;
        p.field_71096_bN = p.field_71095_bQ = p.field_70163_u;
        p.field_71097_bO = p.field_71085_bR = z;
    }

    /** Tourne ce joueur, par rapport au joueur local. */
    static void turn(Object o, float offset) {
        EntityPlayer p = (EntityPlayer) o;
        place(p, p.field_70165_t, p.field_70163_u, p.field_70161_v, Platform.me().field_70177_z + offset);
    }

    static void move(Object o, double by) {
        EntityPlayer p = (EntityPlayer) o;
        place(p, p.field_70165_t + by, p.field_70163_u, p.field_70161_v + by, Platform.me().field_70177_z + 180f);
    }

    static void equip(Object armor, Object elytra) {
        EntityPlayer p = (EntityPlayer) armor;
//#if MC >= 10900
        ((EntityPlayer) elytra).func_184201_a(EntityEquipmentSlot.CHEST, new ItemStack(Items.field_185160_cR)); // setItemStackToSlot, ELYTRA
        p.func_184201_a(EntityEquipmentSlot.CHEST, new ItemStack(Items.field_151163_ad));
        p.func_184201_a(EntityEquipmentSlot.LEGS, new ItemStack(Items.field_151173_ae));
//#else
        // emplacements d'armure : bottes, jambières, plastron, casque
        p.field_71071_by.field_70460_b[2] = new ItemStack(Items.field_151163_ad); // inventory.armorInventory
        p.field_71071_by.field_70460_b[1] = new ItemStack(Items.field_151173_ae);
//#endif
    }
}
