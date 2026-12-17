package lithavo.companion;

import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.Logger;

import java.util.Collections;

/**
 * Lithavo Companion : ajouté par Lithavo Launcher au lancement, uniquement quand des cosmétiques, des émotes, le badge ou
 * la disposition Lithavo de l'écran titre sont activés. Rien n'est envoyé aux serveurs Minecraft : les joueurs Lithavo se
 * reconnaissent, se voient habillés et voient leurs émotes par l'API Lithavo (voir BadgeClient et Others).
 *
 * Cette partie est commune à toutes les versions du jeu. Ce qui change d'une version à l'autre est dans Platform, Badge,
 * EmoteWheelScreen, TestKit et les crochets de chaque famille de versions (dossiers main, companion-mod-26, legacy).
 */
public final class LithavoCompanion {
    public static final Logger LOG = LogManager.getLogger("Lithavo Companion");
    private static int ticks;
    private static boolean badgeBroken;

    private LithavoCompanion() {
    }

    public static void start() {
        Config.get();
        LOG.info("[Lithavo] Companion prêt ({}) ; écran titre : {}", Config.describe(), Config.layoutLithavo() ? "disposition Lithavo" : "disposition d'origine");
        if (SelfTest.enabled()) LOG.info("[Lithavo selftest] mode {}", SelfTest.mode());
    }

    /** Fin de chaque tick du client. */
    public static void tick() {
        Emotes.tick();
        if (!badgeBroken && ++ticks % 20 == 0 && BadgeClient.enabled()) {
            try {
                BadgeClient.tick(Platform.userId(), Platform.inWorld() ? Platform.online() : Collections.emptyList());
            } catch (Throwable t) {
                badgeBroken = true;
                LOG.warn("[Lithavo] badge désactivé", t);
            }
        }
        Others.tick();
        if (SelfTest.enabled()) SelfTest.tick();
    }
}
