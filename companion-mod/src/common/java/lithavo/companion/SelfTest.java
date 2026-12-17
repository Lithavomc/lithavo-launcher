package lithavo.companion;

/**
 * Auto-test du développement (inactif sauf si -Dlithavo.selftest=title|pause|cosmetics|reload|emotes|badge|social|server) :
 * capture de l'écran titre, monde plat jetable, étapes du mode demandé (menu pause ici, avec le bouton de l'agent
 * Lithavo ; le reste dans Tests), puis fermeture du jeu.
 */
public final class SelfTest {
    private static int stage;
    private static int wait;
    private static int patience;
    private static boolean hidden;

    private SelfTest() {
    }

    public static boolean enabled() {
        return !Tests.MODE.isEmpty();
    }

    public static String mode() {
        return Tests.MODE;
    }

    static void tick() {
        if (!hidden) {
            // fenêtre cachée : le test ne prend ni la souris ni le clavier, et rien ne vient le perturber
            hidden = true;
            try {
                if (!Boolean.getBoolean("lithavo.selftest.window")) TestKit.hideWindow();
            } catch (Throwable t) {
                Tests.log("fenêtre laissée visible : " + t);
            }
        }
        if (wait > 0) {
            wait--;
            return;
        }
        try {
            switch (stage) {
                case 0:
                    if (TestKit.titleShown()) {
                        wait = 70;
                        stage = 1;
                    }
                    break;
                case 1:
                    Tests.shot("title");
                    stage = "title".equals(Tests.MODE) ? 90 : 2;
                    wait = 20;
                    break;
                case 2:
                    Tests.log("ouverture d'un monde plat de test");
                    TestKit.openWorld();
                    stage = 3;
                    break;
                case 3:
                    // sauvegarde préparée pour une version plus ancienne : le jeu peut demander une confirmation
                    if (Platform.me() != null && Platform.inWorld() && !Platform.screenOpen()) {
                        Tests.log("monde chargé");
                        wait = 100;
                        stage = "pause".equals(Tests.MODE) ? 30 : 4;
                    } else if (++patience % 40 == 0) {
                        TestKit.confirm();
                        if (patience > 3600) {
                            Tests.log("ÉCHEC : monde non chargé");
                            stage = 90;
                        }
                    }
                    break;
                case 4:
                    if (Tests.tick()) stage = 90;
                    break;
                case 30:
                    TestKit.pauseScreen();
                    wait = 60;
                    stage = 31;
                    break;
                case 31:
                    Tests.shot("pause");
                    wait = 20;
                    stage = 90;
                    break;
                case 90:
                    Tests.log("terminé");
                    stage = 91;
                    TestKit.quit();
                    break;
                default:
            }
        } catch (Throwable t) {
            LithavoCompanion.LOG.error("[Lithavo selftest] échec à l'étape " + stage, t);
            stage = stage == 90 ? 91 : 90;
        }
    }
}
