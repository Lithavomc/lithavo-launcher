package lithavo.companion;

import java.util.List;

/**
 * Roue des émotes : maintenir la touche, viser une émote avec la souris et relâcher (ou cliquer). Un appui bref laisse
 * la roue ouverte : on choisit alors au clic, avec les touches 1 à 8, ou on ferme avec Échap ou la même touche.
 * Le jeu n'est pas mis en pause. Ici : géométrie, dessin et choix, communs à toutes les versions ; l'écran du jeu
 * (EmoteWheelScreen) transmet la souris et le clavier.
 */
public final class Wheel {
    /** Ce que l'écran sait dessiner. */
    public interface Canvas {
        void fill(int x0, int y0, int x1, int y1, int color);

        void text(String s, int x, int y, int color, boolean shadow);

        int width(String s);
    }

    /** Couleur d'accent choisie dans le launcher, et le fond assombri du choix survolé. */
    private static final int ACCENT = accent();
    private static final int ACCENT_BG = 0xF0000000 | (mix(ACCENT >> 16 & 255, 13) << 16) | (mix(ACCENT >> 8 & 255, 17) << 8) | mix(ACCENT & 255, 24);

    /** Pour l'auto-test : émote visée sans déplacer la souris du système. */
    static int forcedHover = -1;

    private final List<Emotes.Emote> emotes;
    private final Runnable close;
    private final long opened = System.nanoTime();
    /** Touche déjà relâchée (appui bref avant l'ouverture) : la roue reste ouverte jusqu'au choix. */
    private boolean released = !Emotes.keyHeld();
    private int hovered = -1;
    private int width;
    private int height;

    public Wheel(List<Emotes.Emote> emotes, Runnable close) {
        this.emotes = emotes;
        this.close = close;
    }

    private static int accent() {
        try {
            return 0xFF000000 | Integer.parseInt(Config.get().get("accent").getAsString().substring(1), 16);
        } catch (RuntimeException e) {
            return 0xFF2FD9C7;
        }
    }

    private static void outline(Canvas g, int x, int y, int w, int h, int color) {
        g.fill(x, y, x + w, y + 1, color);
        g.fill(x, y + h - 1, x + w, y + h, color);
        g.fill(x, y + 1, x + 1, y + h - 1, color);
        g.fill(x + w - 1, y + 1, x + w, y + h - 1, color);
    }

    private static void centered(Canvas g, String s, int x, int y, int color) {
        g.text(s, x - g.width(s) / 2, y, color, true);
    }

    private static int mix(int c, int dark) {
        return Math.round(dark + (c - dark) * 0.24f);
    }

    /**
     * Rayon vertical de la roue. Les étiquettes étant larges et basses, la roue est une ellipse (rayon horizontal
     * 1,25 fois plus grand). Au minimum (70 px), l'étiquette du haut garde 4 px d'écart avec ses voisines en
     * diagonale : 0,29 × r − hauteur d'une étiquette (16).
     */
    private float radiusY() {
        return Io.clamp(Math.min(width, height) * 0.27f, 70f, 96f);
    }

    private float radiusX() {
        return radiusY() * 1.25f;
    }

    /** Centre un peu au-dessus du milieu, pour laisser la barre d'action et les cœurs dégagés en bas. */
    private int centerY() {
        return height / 2 - 12;
    }

    private int indexAt(double mx, double my) {
        int n = emotes.size();
        if (n == 0) return -1;
        double dx = mx - width / 2.0;
        double dy = my - centerY();
        if (dx * dx + dy * dy < 22 * 22) return -1;
        double a = Math.toDegrees(Math.atan2(dy / radiusY(), dx / radiusX())) + 90.0;
        double step = 360.0 / n;
        return Math.floorMod((int) Math.round(a / step), n);
    }

    public void draw(Canvas g, int screenWidth, int screenHeight, double mouseX, double mouseY) {
        width = screenWidth;
        height = screenHeight;
        hovered = forcedHover >= 0 ? forcedHover : indexAt(mouseX, mouseY);
        int cx = width / 2;
        int cy = centerY();
        int n = emotes.size();
        float rx = radiusX();
        float ry = radiusY();
        // anneau de points
        for (int i = 0; i < 48; i++) {
            double a = i * Math.PI * 2 / 48;
            int x = cx + (int) Math.round(Math.cos(a) * rx * 0.55);
            int y = cy + (int) Math.round(Math.sin(a) * ry * 0.55);
            g.fill(x, y, x + 1, y + 1, 0x66FFFFFF);
        }
        for (int i = 0; i < n; i++) {
            double a = Math.toRadians(-90 + i * 360.0 / n);
            int x = cx + (int) Math.round(Math.cos(a) * rx);
            int y = cy + (int) Math.round(Math.sin(a) * ry);
            String label = emotes.get(i).name;
            String num = String.valueOf(i + 1);
            // [marge 5][numéro][espace 5][nom][marge 7] : le numéro ne chevauche jamais le nom
            int numW = g.width(num);
            int w = 5 + numW + 5 + g.width(label) + 7;
            int h = 16;
            int left = x - w / 2;
            int top = y - h / 2;
            boolean on = i == hovered;
            g.fill(left, top, left + w, top + h, on ? ACCENT_BG : 0xD00D1118);
            outline(g, left, top, w, h, on ? ACCENT : 0x40FFFFFF);
            g.text(num, left + 5, y - 4, on ? ACCENT : 0x80FFFFFF, false);
            g.text(label, left + 5 + numW + 5, y - 4, on ? 0xFFFFFFFF : 0xFFD3DAE4, true);
            if (on) {
                // trait du centre vers l'émote visée
                for (int s = 5; s < 14; s++) {
                    int px = cx + (int) Math.round(Math.cos(a) * rx * s / 20.0);
                    int py = cy + (int) Math.round(Math.sin(a) * ry * s / 20.0);
                    g.fill(px, py, px + 2, py + 2, ACCENT);
                }
            }
        }
        centered(g, Emotes.title(), cx, cy - 4, 0xFFFFFFFF);
        // aide au-dessus de la roue : en dessous, elle passerait sur les cœurs et la barre d'action
        List<String> hint = Emotes.hint();
        int hy = Math.max(4, cy - (int) ry - 8 - 6 - hint.size() * 10);
        for (int i = 0; i < hint.size(); i++) centered(g, hint.get(i), cx, hy + i * 10, i == 0 ? 0xD0FFFFFF : 0x90FFFFFF);
    }

    private void choose(int i) {
        close.run();
        if (i >= 0 && i < emotes.size()) Emotes.play(emotes.get(i));
    }

    /** `key` : caractère ASCII de la touche (majuscule ou chiffre), 0 pour les autres. Vrai si la roue s'en occupe. */
    public boolean keyPressed(int key) {
        if (key == Emotes.key()) {
            if (released) close.run();
            return true;
        }
        if (key >= '1' && key <= '8') {
            choose(key - '1');
            return true;
        }
        return false;
    }

    public boolean keyReleased(int key) {
        if (key != Emotes.key() || released) return false;
        released = true;
        if (hovered >= 0) choose(hovered);
        else if (System.nanoTime() - opened > 350_000_000L) close.run();
        return true;
    }

    /** Clic gauche. */
    public void click(double mouseX, double mouseY) {
        int i = indexAt(mouseX, mouseY);
        if (i >= 0) choose(i);
        else close.run();
    }
}
