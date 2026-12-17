package lithavo.companion;

import java.util.List;
import java.util.UUID;

/**
 * Auto-tests du développement, dans un monde jetable ouvert par SelfTest (inactifs sauf si -Dlithavo.selftest=…). Les
 * captures sont prises par le jeu lui-même, dans screenshots/.
 * cosmetics : joueur de face, de dos, dans l'inventaire ; reload : en plus, attend que le launcher réécrive la
 * configuration ; emotes : touche de la roue simulée (même chemin que le clavier), roue, chaque émote, interruption par
 * un déplacement ; badge : deux faux joueurs, l'un connu de l'API, l'autre non ; social : deux faux joueurs Lithavo
 * habillés, qui lancent des émotes par l'API, puis réglage « voir les autres » coupé. Les étapes « attente » de ce
 * dernier sont pilotées de l'extérieur, d'après ce journal (test-data/social.mjs).
 */
final class Tests {
    static final String MODE = System.getProperty("lithavo.selftest", "");
    /** faux joueurs : Lina, et Robin_07 (inconnu de l'API Lithavo dans le test du badge) */
    static final UUID KNOWN = UUID.fromString("11111111-1111-4111-8111-111111111111");
    static final UUID UNKNOWN = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static int stage;
    private static int wait;
    private static int patience;
    private static int generation;
    private static int emoteIndex;
    /** tout à la suite, en une seule partie : cosmétiques, émotes, autres joueurs */
    private static final boolean ALL = "complet".equals(MODE);

    private Tests() {
    }

    static void log(String s) {
        LithavoCompanion.LOG.info("[Lithavo selftest] {}", s);
    }

    static void shot(String name) {
        TestKit.shot("lithavo-selftest-" + name + ".png", r -> log("capture " + name + " : " + r));
    }

    private static void next(int s, int ticks) {
        stage = s;
        wait = ticks;
    }

    /** Attend `ok` pendant `ticks` au plus ; faux quand il faut passer à la suite. */
    private static boolean waiting(boolean ok, int ticks, String what) {
        if (ok) {
            patience = 0;
            log(what + " : OK");
            return false;
        }
        if (patience == 0) patience = ticks;
        if (--patience > 0) return true;
        patience = 0;
        log("ÉCHEC : " + what);
        return false;
    }

    private static Object player(UUID id) {
        Object p = Emotes.playerOf(id);
        if (p == null) throw new IllegalStateException("faux joueur absent");
        return p;
    }

    private static void turn(float offset) {
        for (UUID id : new UUID[] {KNOWN, UNKNOWN}) TestKit.turn(player(id), offset);
    }

    /** Un pas de test ; vrai quand tout est terminé. */
    static boolean tick() {
        if (wait > 0) {
            wait--;
            return false;
        }
        switch (stage) {
            case 0: {
                TestKit.lookAhead();
                switch (MODE) {
                    case "emotes":
                        next(50, 0);
                        break;
                    case "badge":
                        next(60, 0);
                        break;
                    case "social":
                        next(70, 0);
                        break;
                    default:
                        next(4, 0);
                }
                break;
            }
            // ---- cosmétiques
            case 4: {
                TestKit.hideHud(true);
                Platform.camera(Platform.FRONT);
                next(5, 40);
                break;
            }
            case 5: {
                shot("front");
                log("objets dessinés : " + Look.drawn);
                if ("reload".equals(MODE)) {
                    generation = Config.generation();
                    log("attente d'une nouvelle configuration du launcher");
                    next(20, 10);
                    return false;
                }
                Platform.camera(Platform.BACK);
                next(6, 40);
                break;
            }
            case 6: {
                shot("back");
                TestKit.hideHud(false);
                Platform.camera(Platform.FIRST_PERSON);
                TestKit.openInventory();
                next(7, 30);
                break;
            }
            case 7: {
                shot("inventory");
                if (ALL) TestKit.closeScreen();
                next(ALL ? 50 : 90, 20);
                break;
            }
            case 20: {
                if (!waiting(Config.generation() != generation, 1200, "configuration modifiée reçue")) next(21, 40);
                break;
            }
            case 21: {
                shot("reloaded");
                next(90, 20);
                break;
            }
            // ---- émotes
            case 50: {
                Platform.camera(Platform.FIRST_PERSON);
                List<Emotes.Emote> list = Emotes.list();
                log("émotes reçues : " + list.size() + ", touche " + (char) Emotes.key());
                if (list.isEmpty()) {
                    stage = 90;
                    return false;
                }
                TestKit.pressEmoteKey(true);
                next(51, 10);
                break;
            }
            case 51: {
                log(TestKit.wheelOpen() ? "roue ouverte par la touche" : "ÉCHEC : roue non ouverte");
                Wheel.forcedHover = 0;
                next(52, 10);
                break;
            }
            case 52: {
                shot("wheel");
                TestKit.pressEmoteKey(false);
                Wheel.forcedHover = -1;
                emoteIndex = 0;
                next(53, 1);
                break;
            }
            case 53: {
                Emotes.Emote e = Emotes.playing();
                log((e != null ? "émote lancée en relâchant la touche : " + e.id : "ÉCHEC : aucune émote lancée") + " ; écran ouvert " + Platform.screenOpen() + " ; caméra " + Platform.camera());
                TestKit.hideHud(true);
                next(54, Math.max(1, Math.round(Emotes.list().get(0).thumb * 20f) - 2));
                break;
            }
            case 54: {
                Emotes.Emote e = Emotes.list().get(emoteIndex);
                shot("emote-" + e.id);
                log("capture " + e.id + " (compteurs modèle " + Emotes.modelHits + ", racine " + Emotes.rootHits + ")");
                emoteIndex++;
                if (emoteIndex < (ALL ? Math.min(2, Emotes.list().size()) : Emotes.list().size())) next(55, 30);
                else next(56, 50);
                break;
            }
            case 55: {
                Emotes.Emote e = Emotes.list().get(emoteIndex);
                Emotes.play(e);
                next(54, Math.max(1, Math.round(e.thumb * 20f)));
                break;
            }
            case 56: {
                List<Emotes.Emote> list = Emotes.list();
                Emotes.Emote loop = list.stream().filter(x -> x.loop).findFirst().orElse(list.get(0));
                Emotes.stop();
                log("caméra rendue après la série : " + Platform.camera());
                Emotes.play(loop);
                log("test d'interruption avec " + loop.id + " ; caméra " + Platform.camera());
                next(57, 30);
                break;
            }
            case 57: {
                TestKit.walk(true);
                next(58, 12);
                break;
            }
            case 58: {
                TestKit.walk(false);
                log(Emotes.playing() == null ? "interruption par déplacement : OK" : "ÉCHEC : l'émote continue malgré le déplacement");
                log("caméra après l'émote : " + Platform.camera());
                TestKit.hideHud(false);
                next(ALL ? 70 : 90, 20);
                break;
            }
            // ---- badge
            case 60: {
                TestKit.addPlayers();
                next(61, 100);
                break;
            }
            case 61: {
                log("badge : Lina " + BadgeClient.has(KNOWN) + " (attendu true), Robin_07 " + BadgeClient.has(UNKNOWN) + " (attendu false), joueur local " + BadgeClient.has(Platform.uuid(Platform.me())) + " (attendu true)");
                shot("badge-names");
                TestKit.playerList(true);
                next(62, 10);
                break;
            }
            case 62: {
                shot("badge-tab");
                TestKit.playerList(false);
                next(90, 20);
                break;
            }
            // ---- social
            case 70: {
                TestKit.addPlayers();
                next(71, 5);
                break;
            }
            case 71: {
                if (waiting(Looks.of(player(KNOWN)) != null && Looks.of(player(UNKNOWN)) != null, 1200, "tenues des deux joueurs reçues")) return false;
                next(72, 20);
                break;
            }
            case 72: {
                shot("social-face");
                TestKit.playerList(true);
                next(83, 10);
                break;
            }
            case 83: {
                shot("social-liste");
                TestKit.playerList(false);
                turn(0f);
                next(73, 20);
                break;
            }
            case 73: {
                shot("social-dos");
                // élytres : elles gardent leur apparence et remplacent cape et objets du dos ; armure : elle suit les émotes
                TestKit.equip(player(KNOWN), player(UNKNOWN));
                next(82, 20);
                break;
            }
            case 82: {
                shot("social-equipement");
                turn(180f);
                log("attente d'une émote de Lina");
                next(74, 1);
                break;
            }
            case 74: {
                if (waiting(Emotes.playingOf(KNOWN) != null, 600, "émote de Lina reçue")) return false;
                log("émote de Lina : " + Emotes.playingOf(KNOWN));
                next(75, 14);
                break;
            }
            case 75: {
                shot("social-emote");
                log(Emotes.playingOf(KNOWN) != null ? "émote en cours" : "ÉCHEC : émote déjà terminée");
                TestKit.move(player(KNOWN), 0.4);
                next(76, 10);
                break;
            }
            case 76: {
                log(Emotes.playingOf(KNOWN) == null ? "interruption chez l'autre par son déplacement : OK" : "ÉCHEC : l'émote de l'autre continue malgré son déplacement");
                log("attente d'une boucle de Robin_07");
                next(77, 1);
                break;
            }
            case 77: {
                if (waiting(Emotes.playingOf(UNKNOWN) != null, 600, "boucle de Robin_07 reçue")) return false;
                log("boucle de Robin_07 : " + Emotes.playingOf(UNKNOWN));
                // plus longtemps qu'une émote simple : elle continue tant qu'elle est annoncée
                next(78, 160);
                break;
            }
            case 78: {
                shot("social-boucle");
                log(Emotes.playingOf(UNKNOWN) != null ? "boucle toujours en cours : OK" : "ÉCHEC : boucle arrêtée trop tôt");
                log("attente de la fin de la boucle");
                next(79, 1);
                break;
            }
            case 79: {
                if (waiting(Emotes.playingOf(UNKNOWN) == null, 600, "fin de la boucle reçue")) return false;
                List<Emotes.Emote> list = Emotes.list();
                if (list.isEmpty()) log("ÉCHEC : aucune émote équipée");
                else Emotes.play(list.get(0));
                log("attente du réglage des autres coupé");
                next(80, 1);
                break;
            }
            case 80: {
                if (waiting(!Others.enabled(), 1200, "réglage « voir les autres » coupé")) return false;
                next(81, 40);
                break;
            }
            case 81: {
                log(Looks.of(player(KNOWN)) == null && BadgeClient.has(KNOWN) ? "tenues masquées, badge conservé : OK" : "ÉCHEC : tenue encore affichée ou badge perdu");
                shot("social-masque");
                next(90, 20);
                break;
            }
            default: {
                return true;
            }
        }
        return false;
    }

}
