package lithavo.companion;

//#if MC >= 11500
import com.mojang.blaze3d.vertex.PoseStack;
//#endif
//#if MC >= 11602
import net.minecraft.client.CameraType;
//#endif
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.geom.ModelPart;
//#if MC >= 11700
import net.minecraft.client.model.geom.PartPose;
import net.minecraft.client.model.geom.builders.CubeDeformation;
import net.minecraft.client.model.geom.builders.CubeListBuilder;
import net.minecraft.client.model.geom.builders.LayerDefinition;
import net.minecraft.client.model.geom.builders.MeshDefinition;
//#endif
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.player.LocalPlayer;
//#if MC >= 12111
import net.minecraft.resources.Identifier;
//#else
import net.minecraft.resources.ResourceLocation;
//#endif
//#if MC >= 12102
import net.minecraft.world.entity.player.Input;
//#else
import net.minecraft.client.player.Input;
//#endif
//#if MC >= 11903
import org.joml.Quaternionf;
//#elif MC >= 11500
import com.mojang.math.Vector3f;
//#else
import org.lwjgl.opengl.GL11;
//#endif

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

/** Ce qui s'écrit différemment selon la version de Minecraft (ici : 1.16.5 à 1.21.11). */
public final class Platform {
    static final int FIRST_PERSON = 0;
    static final int BACK = 1;
    static final int FRONT = 2;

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
//#if MC >= 12002
        return mc().getUser().getProfileId();
//#else
        return mc().getUser().getGameProfile().getId();
//#endif
    }

    /** Joueurs connectés au serveur. */
    static List<UUID> online() {
        List<UUID> out = new ArrayList<>();
        if (mc().getConnection() != null) for (PlayerInfo p : mc().getConnection().getOnlinePlayers()) out.add(id(p));
        return out;
    }

    public static UUID id(PlayerInfo p) {
//#if MC >= 12109
        return p.getProfile().id();
//#else
        return p.getProfile().getId();
//#endif
    }

    static UUID uuid(Object p) {
        return ((AbstractClientPlayer) p).getUUID();
    }

    static boolean invisible(Object p) {
        return ((AbstractClientPlayer) p).isInvisible();
    }

    static double[] position(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
//#if MC >= 11500
        return new double[] {p.getX(), p.getY(), p.getZ()};
//#else
        return new double[] {p.x, p.y, p.z};
//#endif
    }

    static float health(Object p) {
        return ((AbstractClientPlayer) p).getHealth();
    }

    /** Situations où une émote ne démarre pas (et s'interrompt si elle joue). */
    static boolean cannotEmote(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        return p.isPassenger() || p.isSwimming() || p.isFallFlying() || p.isSleeping() || p.getHealth() <= 0f || p.isSpectator();
    }

    /** Un autre joueur donne un coup, est blessé ou s'accroupit. */
    static boolean acting(Object o) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        return p.getAttackAnim(1f) > 0f || p.hurtTime > 0 || sneaking(p);
    }

    private static boolean sneaking(AbstractClientPlayer p) {
//#if MC >= 11500
        return p.isCrouching();
//#else
        return p.isVisuallySneaking();
//#endif
    }

    /** Le joueur local se déplace, saute, s'accroupit, frappe ou utilise un objet. */
    static boolean controls() {
        LocalPlayer p = mc().player;
        if (mc().options.keyAttack.isDown() || mc().options.keyUse.isDown()) return true;
//#if MC >= 12102
        Input in = p.input == null ? null : p.input.keyPresses;
        return in != null && (in.forward() || in.backward() || in.left() || in.right() || in.jump() || in.shift());
//#else
        Input in = p.input;
//#if MC >= 11500
        return in != null && (in.up || in.down || in.left || in.right || in.jumping || in.shiftKeyDown);
//#else
        return in != null && (in.up || in.down || in.left || in.right || in.jumping || in.sneakKeyDown);
//#endif
//#endif
    }

    // ------------------------------------------------------------------ écran et caméra

    static boolean screenOpen() {
        return mc().screen != null;
    }

    static void openWheel(List<Emotes.Emote> list) {
        mc().setScreen(new EmoteWheelScreen(list));
    }

    static int camera() {
//#if MC >= 11602
        CameraType c = mc().options.getCameraType();
        return c.isFirstPerson() ? FIRST_PERSON : c.isMirrored() ? FRONT : BACK;
//#else
        return mc().options.thirdPersonView;
//#endif
    }

    static void camera(int mode) {
//#if MC >= 11602
        mc().options.setCameraType(mode == FIRST_PERSON ? CameraType.FIRST_PERSON : mode == BACK ? CameraType.THIRD_PERSON_BACK : CameraType.THIRD_PERSON_FRONT);
//#else
        mc().options.thirdPersonView = mode;
//#endif
    }

    // ------------------------------------------------------------------ dessin

    /** Identifiant de texture du jeu. */
    static Object id(String s) {
//#if MC >= 12111
        return Identifier.parse(s);
//#elif MC >= 12100
        return ResourceLocation.parse(s);
//#else
        return new ResourceLocation(s);
//#endif
    }

    /** Modèle fait de boîtes : u, v, x, y, z, largeur, hauteur, profondeur, épaississement. */
    static Object mesh(List<float[]> boxes, int w, int h) {
//#if MC >= 11700
        MeshDefinition mesh = new MeshDefinition();
        CubeListBuilder b = CubeListBuilder.create();
        for (float[] x : boxes) b.texOffs((int) x[0], (int) x[1]).addBox(x[2], x[3], x[4], x[5], x[6], x[7], new CubeDeformation(x[8]));
        mesh.getRoot().addOrReplaceChild("g", b, PartPose.ZERO);
        return LayerDefinition.create(mesh, w, h).bakeRoot().getChild("g");
//#elif MC < 11500
        ModelPart part = new ModelPart(new net.minecraft.client.model.Model() { }, 0, 0);
        part.setTexSize(w, h);
        for (float[] x : boxes) {
            part.texOffs((int) x[0], (int) x[1]);
            part.addBox(x[2], x[3], x[4], (int) x[5], (int) x[6], (int) x[7], x[8]);
        }
        return part;
//#else
        ModelPart part = new ModelPart(w, h, 0, 0);
        for (float[] x : boxes) part.texOffs((int) x[0], (int) x[1]).addBox(x[2], x[3], x[4], x[5], x[6], x[7], x[8]);
        return part;
//#endif
    }

    static void translate(Object pose, float x, float y, float z) {
//#if MC >= 11500
        ((PoseStack) pose).translate(x, y, z);
//#else
        GL11.glTranslatef(x, y, z);
//#endif
    }

    /** Angles en radians, appliqués dans l'ordre Z, Y, X. */
    static void rotate(Object pose, float x, float y, float z) {
//#if MC >= 11903
        ((PoseStack) pose).mulPose(new Quaternionf().rotationZYX(z, y, x));
//#elif MC < 11500
        float deg = (float) (180 / Math.PI);
        if (z != 0f) GL11.glRotatef(z * deg, 0f, 0f, 1f);
        if (y != 0f) GL11.glRotatef(y * deg, 0f, 1f, 0f);
        if (x != 0f) GL11.glRotatef(x * deg, 1f, 0f, 0f);
//#else
        PoseStack p = (PoseStack) pose;
        if (z != 0f) p.mulPose(Vector3f.ZP.rotation(z));
        if (y != 0f) p.mulPose(Vector3f.YP.rotation(y));
        if (x != 0f) p.mulPose(Vector3f.XP.rotation(x));
//#endif
    }

    static void scale(Object pose, float s) {
//#if MC >= 11500
        ((PoseStack) pose).scale(s, s, s);
//#else
        GL11.glScalef(s, s, s);
//#endif
    }

    /** Position de repos d'une partie du corps, ou null si cette version ne la garde pas. */
    static float[] rest(Object part) {
//#if MC >= 12102
        PartPose r = ((ModelPart) part).getInitialPose();
        return new float[] {r.x(), r.y(), r.z()};
//#elif MC >= 11903
        PartPose r = ((ModelPart) part).getInitialPose();
        return new float[] {r.x, r.y, r.z};
//#else
        return null;
//#endif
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
