package lithavo.companion;

import com.mojang.blaze3d.platform.InputConstants;
import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.CameraType;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.geom.PartPose;
import net.minecraft.client.model.geom.builders.CubeDeformation;
import net.minecraft.client.model.geom.builders.CubeListBuilder;
import net.minecraft.client.model.geom.builders.LayerDefinition;
import net.minecraft.client.model.geom.builders.MeshDefinition;
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.player.Input;
import org.joml.Matrix4f;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/**
 * Ce qui s'écrit différemment selon la version de Minecraft (ici : 26.x). Le même fichier sert de 26.1 à 26.4 : ce qui a
 * changé de place entre ces versions (écran affiché, codes des touches, image du jeu) est cherché au démarrage.
 */
public final class Platform {
    static final int FIRST_PERSON = 0;
    static final int BACK = 1;
    static final int FRONT = 2;

    /** écran affiché : Minecraft.screen en 26.1, Minecraft.gui ensuite */
    private static final Field SCREEN_FIELD = field(Minecraft.class, "screen");
    private static final Method SCREEN = SCREEN_FIELD != null ? null : method(guiClass(), "screen");
    private static final Method SET_SCREEN = SCREEN_FIELD != null ? method(Minecraft.class, "setScreen", Screen.class) : method(guiClass(), "setScreen", Screen.class);
    /** mouvement du bras : nom changé en 26.3 */
    private static final Method SWING = swing();
    /** codes des touches et des boutons : GLFW jusqu'à 26.2, SDL à partir de 26.3 */
    static final int KEY_A = constant("KEY_A", 65);
    private static final int KEY_1 = constant("KEY_1", 49);
    private static final int LEFT = constant("MOUSE_BUTTON_LEFT", 0);

    private Platform() {
    }

    private static Minecraft mc() {
        return Minecraft.getInstance();
    }

    // ------------------------------------------------------------------ joueurs

    /** Joueur local, ou null. */
    static Object me() {
        return mc().player;
    }

    static boolean inWorld() {
        return mc().level != null;
    }

    static Iterable<?> players() {
        return mc().level == null ? Collections.emptyList() : mc().level.players();
    }

    /** Compte avec lequel le jeu est lancé. */
    static UUID userId() {
        return mc().getUser().getProfileId();
    }

    /** Joueurs connectés au serveur. */
    static List<UUID> online() {
        List<UUID> out = new ArrayList<>();
        if (mc().getConnection() != null) for (PlayerInfo p : mc().getConnection().getOnlinePlayers()) out.add(p.getProfile().id());
        return out;
    }

    static UUID uuid(Object p) {
        return ((AbstractClientPlayer) p).getUUID();
    }

    static boolean invisible(Object p) {
        return ((AbstractClientPlayer) p).isInvisible();
    }

    static double[] position(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        return new double[] {p.getX(), p.getY(), p.getZ()};
    }

    static float health(Object p) {
        return ((AbstractClientPlayer) p).getHealth();
    }

    /** Situations où une émote ne démarre pas (et s'interrompt si elle joue). */
    static boolean cannotEmote(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        return p.isPassenger() || p.isSwimming() || p.isFallFlying() || p.isSleeping() || p.isDeadOrDying() || p.isSpectator();
    }

    /** Un autre joueur donne un coup, est blessé ou s'accroupit. */
    static boolean acting(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        return swinging(p) || p.hurtTime > 0 || p.isCrouching();
    }

    /** Le joueur local se déplace, saute, s'accroupit, frappe ou utilise un objet. */
    static boolean controls() {
        LocalPlayer p = mc().player;
        if (mc().options.keyAttack.isDown() || mc().options.keyUse.isDown()) return true;
        Input in = p.input == null ? null : p.input.keyPresses;
        return in != null && (in.forward() || in.backward() || in.left() || in.right() || in.jump() || in.shift());
    }

    // ------------------------------------------------------------------ écran et caméra

    private static Class<?> guiClass() {
        return field(Minecraft.class, "gui").getType();
    }

    private static Field field(Class<?> c, String name) {
        try {
            return c.getField(name);
        } catch (NoSuchFieldException e) {
            return null;
        }
    }

    private static Method method(Class<?> c, String name, Class<?>... args) {
        try {
            return c.getMethod(name, args);
        } catch (NoSuchMethodException e) {
            throw new IllegalStateException(name, e);
        }
    }

    private static Method swing() {
        try {
            return LivingEntity.class.getMethod("getSwingAnimation", float.class);
        } catch (NoSuchMethodException e) {
            return method(LivingEntity.class, "getAttackAnim", float.class);
        }
    }

    private static int constant(String name, int fallback) {
        try {
            return InputConstants.class.getField(name).getInt(null);
        } catch (ReflectiveOperationException e) {
            return fallback;
        }
    }

    static Object id(String s) {
        return Identifier.parse(s);
    }

    /** Écran affiché, ou null. */
    static Object screen() {
        try {
            return SCREEN_FIELD != null ? SCREEN_FIELD.get(mc()) : SCREEN.invoke(mc().gui);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    static void setScreen(Screen s) {
        try {
            SET_SCREEN.invoke(SCREEN_FIELD != null ? mc() : mc().gui, s);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    static boolean screenOpen() {
        return screen() != null;
    }

    static void openWheel(List<Emotes.Emote> list) {
        setScreen(new EmoteWheelScreen(list));
    }

    static int camera() {
        CameraType c = mc().options.getCameraType();
        return c.isFirstPerson() ? FIRST_PERSON : c.isMirrored() ? FRONT : BACK;
    }

    static void camera(int mode) {
        mc().options.setCameraType(mode == FIRST_PERSON ? CameraType.FIRST_PERSON : mode == BACK ? CameraType.THIRD_PERSON_BACK : CameraType.THIRD_PERSON_FRONT);
    }

    /** Lettre ou chiffre (1 à 9) de cette touche, 0 pour les autres. */
    public static int ascii(int key) {
        if (key >= KEY_A && key < KEY_A + 26) return 'A' + key - KEY_A;
        return key >= KEY_1 && key < KEY_1 + 9 ? '1' + key - KEY_1 : 0;
    }

    static boolean leftButton(int button) {
        return button == LEFT;
    }

    /** Le joueur donne un coup. */
    private static boolean swinging(AbstractClientPlayer p) {
        try {
            return ((Number) SWING.invoke(p, 1f)).floatValue() > 0f;
        } catch (ReflectiveOperationException e) {
            return false;
        }
    }

    // ------------------------------------------------------------------ dessin

    /** Modèle fait de boîtes : u, v, x, y, z, largeur, hauteur, profondeur, épaississement. */
    static Object mesh(List<float[]> boxes, int w, int h) {
        MeshDefinition mesh = new MeshDefinition();
        CubeListBuilder b = CubeListBuilder.create();
        for (float[] x : boxes) b.texOffs((int) x[0], (int) x[1]).addBox(x[2], x[3], x[4], x[5], x[6], x[7], new CubeDeformation(x[8]));
        mesh.getRoot().addOrReplaceChild("g", b, PartPose.ZERO);
        return LayerDefinition.create(mesh, w, h).bakeRoot().getChild("g");
    }

    static void translate(Object pose, float x, float y, float z) {
        ((PoseStack) pose).translate(x, y, z);
    }

    /** Angles en radians, appliqués dans l'ordre Z, Y, X. */
    static void rotate(Object pose, float x, float y, float z) {
        ((PoseStack) pose).mulPose(new Matrix4f().rotationZYX(z, y, x));
    }

    static void scale(Object pose, float s) {
        ((PoseStack) pose).scale(s, s, s);
    }

    /** Position de repos d'une partie du corps. */
    static float[] rest(Object part) {
        PartPose r = ((ModelPart) part).getInitialPose();
        return new float[] {r.x(), r.y(), r.z()};
    }

    private static float lerp(float w, float a, float b) {
        return a + (b - a) * w;
    }

    static void pose(Object part, float w, float rx, float ry, float rz, float x, float y, float z) {
        ModelPart p = (ModelPart) part;
        p.xRot = lerp(w, p.xRot, rx);
        p.yRot = lerp(w, p.yRot, ry);
        p.zRot = lerp(w, p.zRot, rz);
        p.x = lerp(w, p.x, x);
        p.y = lerp(w, p.y, y);
        p.z = lerp(w, p.z, z);
    }
}
