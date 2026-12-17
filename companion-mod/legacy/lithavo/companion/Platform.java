package lithavo.companion;

import com.mojang.authlib.GameProfile;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.ModelBase;
import net.minecraft.client.model.ModelRenderer;
import net.minecraft.client.settings.GameSettings;
import net.minecraft.client.settings.KeyBinding;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.util.ResourceLocation;
import org.lwjgl.input.Keyboard;
import org.lwjgl.opengl.GL11;

//#if MC >= 10800
import net.minecraft.client.network.NetworkPlayerInfo;
//#endif
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * Ce que le code commun attend du jeu, pour les versions 1.7.10 à 1.12.2 avec Forge. Les membres du jeu y sont écrits avec
 * leur nom « SRG » (func_…, field_…), le même dans toutes ces versions et celui que Forge utilise en jeu : le nom courant
 * est rappelé en commentaire.
 */
final class Platform {
    static final int FIRST_PERSON = 0;
    static final int BACK = 1;
    static final int FRONT = 2;

    private Platform() {
    }

    static Minecraft mc() {
        return Minecraft.func_71410_x(); // getMinecraft
    }

    // ------------------------------------------------------------------ joueurs

    static EntityPlayer me() {
        return mc().field_71439_g; // thePlayer
    }

    static boolean inWorld() {
        return mc().field_71441_e != null; // theWorld
    }

    static Iterable<?> players() {
        return inWorld() ? mc().field_71441_e.field_73010_i : Collections.emptyList(); // playerEntities
    }

    /** Compte avec lequel le jeu est lancé. */
    static UUID userId() {
        return id(mc().func_110432_I().func_148256_e()); // getSession().getProfile()
    }

    /** En 1.7.2, l'identifiant du profil est encore un texte, parfois sans tirets. */
    private static UUID id(GameProfile p) {
        Object id = p.getId();
        if (id == null || id instanceof UUID) return (UUID) id;
        String s = id.toString().replace("-", "");
        return s.length() != 32 ? null : UUID.fromString(s.replaceFirst("(.{8})(.{4})(.{4})(.{4})(.{12})", "$1-$2-$3-$4-$5"));
    }

    /** Joueurs connectés au serveur ; en 1.7.10, le jeu n'a que leurs noms : seuls les joueurs proches sont connus. */
    static List<UUID> online() {
        List<UUID> out = new ArrayList<>();
//#if MC >= 10800
        if (mc().func_147114_u() != null) // getNetHandler
            for (Object i : mc().func_147114_u().func_175106_d()) out.add(id(((NetworkPlayerInfo) i).func_178845_a())); // getPlayerInfoMap, getGameProfile
//#else
        for (Object p : players()) out.add(uuid(p));
//#endif
        return out;
    }

    static UUID uuid(Object p) {
        UUID id = id(((EntityPlayer) p).func_146103_bH()); // getGameProfile
        return id != null ? id : ((EntityPlayer) p).func_110124_au(); // getUniqueID
    }

    static boolean invisible(Object p) {
        return ((EntityPlayer) p).func_82150_aj();
    }

    static double[] position(Object o) {
        EntityPlayer p = (EntityPlayer) o;
        return new double[] {p.field_70165_t, p.field_70163_u, p.field_70161_v}; // posX, posY, posZ
    }

    static float health(Object p) {
        return ((EntityPlayer) p).func_110143_aJ();
    }

    /** Situations où une émote ne démarre pas (et s'interrompt si elle joue). */
    static boolean cannotEmote(Object o) {
        EntityPlayer p = (EntityPlayer) o;
//#if MC >= 10900
        if (p.func_184187_bx() != null || p.func_184613_cA()) return true; // getRidingEntity, isElytraFlying
//#else
        if (p.func_70115_ae()) return true; // isRiding
//#endif
//#if MC >= 10800
        if (p.func_175149_v()) return true; // isSpectator
//#endif
        return p.func_70608_bn() || p.field_70128_L || p.func_110143_aJ() <= 0; // isPlayerSleeping, isDead
    }

    /** Un autre joueur donne un coup, est blessé ou s'accroupit. */
    static boolean acting(Object o) {
        EntityPlayer p = (EntityPlayer) o;
        return p.field_82175_bq || p.field_70737_aN > 0 || p.func_70093_af(); // isSwingInProgress, hurtTime, isSneaking
    }

    /** Le joueur local se déplace, saute, s'accroupit, frappe ou utilise un objet. */
    static boolean controls() {
        GameSettings s = mc().field_71474_y;
        for (KeyBinding k : new KeyBinding[] {s.field_74312_F, s.field_74313_G, s.field_74351_w, s.field_74368_y, s.field_74370_x, s.field_74366_z, s.field_74314_A, s.field_74311_E})
            if (k.func_151470_d()) return true; // attaque, utilisation, avancer, reculer, gauche, droite, saut, accroupi
        return false;
    }

    // ------------------------------------------------------------------ écran et caméra

    static boolean screenOpen() {
        return mc().field_71462_r != null; // currentScreen
    }

    static void openWheel(List<Emotes.Emote> list) {
        mc().func_147108_a(new EmoteWheelScreen(list)); // displayGuiScreen
    }

    static int camera() {
        return mc().field_71474_y.field_74320_O; // thirdPersonView
    }

    static void camera(int mode) {
        mc().field_71474_y.field_74320_O = mode;
    }

    /** Caractère ASCII (lettre ou chiffre) d'une touche de LWJGL 2, 0 pour les autres. */
    static int ascii(int key) {
        String name = key <= 0 ? null : Keyboard.getKeyName(key);
        return name != null && name.length() == 1 ? name.charAt(0) : 0;
    }

    // ------------------------------------------------------------------ dessin (la matrice est celle d'OpenGL)

    /** Identifiant de texture du jeu ; l'image est chargée depuis le dossier du launcher. */
    static Object id(String s) {
        ResourceLocation id = new ResourceLocation(s);
        Textures.load(id);
        return id;
    }

    /** Modèle fait de boîtes : u, v, x, y, z, largeur, hauteur, profondeur, épaississement. */
    static Object mesh(List<float[]> boxes, int w, int h) {
        ModelRenderer m = new ModelRenderer(new ModelBase() { }, 0, 0);
        m.func_78787_b(w, h); // setTextureSize
        for (float[] b : boxes) {
            m.func_78784_a((int) b[0], (int) b[1]); // setTextureOffset
            m.func_78790_a(b[2], b[3], b[4], (int) b[5], (int) b[6], (int) b[7], b[8]); // addBox
        }
        return m;
    }

    static void translate(Object pose, float x, float y, float z) {
        GL11.glTranslatef(x, y, z);
    }

    /** Angles en radians, appliqués dans l'ordre Z, Y, X. */
    static void rotate(Object pose, float x, float y, float z) {
        float deg = (float) (180 / Math.PI);
        if (z != 0) GL11.glRotatef(z * deg, 0f, 0f, 1f);
        if (y != 0) GL11.glRotatef(y * deg, 0f, 1f, 0f);
        if (x != 0) GL11.glRotatef(x * deg, 1f, 0f, 0f);
    }

    static void scale(Object pose, float s) {
        GL11.glScalef(s, s, s);
    }

    /** Ces versions ne gardent pas la position de repos des parties du corps. */
    static float[] rest(Object part) {
        return null;
    }

    private static float lerp(float w, float a, float b) {
        return a + (b - a) * w;
    }

    static void pose(Object part, float w, float rx, float ry, float rz, float x, float y, float z) {
        ModelRenderer p = (ModelRenderer) part;
        p.field_78795_f = lerp(w, p.field_78795_f, rx); // rotateAngle
        p.field_78796_g = lerp(w, p.field_78796_g, ry);
        p.field_78808_h = lerp(w, p.field_78808_h, rz);
        p.field_78800_c = lerp(w, p.field_78800_c, x); // rotationPoint
        p.field_78797_d = lerp(w, p.field_78797_d, y);
        p.field_78798_e = lerp(w, p.field_78798_e, z);
    }
}
