package lithavo.agent;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Liaison locale avec le launcher : une connexion TCP sur 127.0.0.1, authentifiée par un jeton
 * aléatoire propre à chaque lancement. Messages JSON, un par ligne, dans les deux sens.
 * Si le launcher n'écoute pas, l'agent continue sans liaison (aucun impact sur le jeu).
 */
final class Bridge {
  private final int port;
  private final String token;
  private final LinkedBlockingQueue<String> queue = new LinkedBlockingQueue<String>(256);
  private volatile Socket socket;

  Bridge(int port, String token) {
    this.port = port;
    this.token = token.replaceAll("[^A-Za-z0-9]", "");
    Thread w = new Thread(new Runnable() {
      public void run() {
        writeLoop();
      }
    }, "Lithavo-Bridge");
    w.setDaemon(true);
    w.start();
  }

  void send(String json) {
    queue.offer(json); // file pleine : le message est abandonné plutôt que de bloquer le jeu
  }

  private boolean connect() {
    try {
      Socket s = new Socket();
      s.connect(new InetSocketAddress("127.0.0.1", port), 2000);
      s.setTcpNoDelay(true);
      OutputStream out = s.getOutputStream();
      String hello = "{\"type\":\"hello\",\"token\":\"" + token + "\",\"java\":\"" + System.getProperty("java.version", "?").replace("\"", "") + "\"}\n";
      out.write(hello.getBytes("UTF-8"));
      out.flush();
      socket = s;
      final BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), "UTF-8"));
      Thread r = new Thread(new Runnable() {
        public void run() {
          try {
            String line;
            while ((line = in.readLine()) != null) {
              try {
                LithavoAgent.onCommand(line);
              } catch (Throwable t) {
                // commande ignorée
              }
            }
          } catch (Throwable t) {
            // connexion fermée
          }
          close();
        }
      }, "Lithavo-Bridge-Read");
      r.setDaemon(true);
      r.start();
      return true;
    } catch (Throwable t) {
      return false;
    }
  }

  private void close() {
    Socket s = socket;
    socket = null;
    if (s != null) {
      try {
        s.close();
      } catch (Throwable t) {
        // déjà fermée
      }
    }
  }

  private void writeLoop() {
    int failures = 0;
    while (true) {
      try {
        if (socket == null) {
          if (!connect()) {
            failures++;
            if (failures == 3) LithavoAgent.log("launcher injoignable : le Menu Lithavo est indisponible pour cette session");
            // On réessaie de temps en temps (le launcher a pu redémarrer)
            Thread.sleep(failures < 5 ? 1000 : 10000);
            queue.clear();
            continue;
          }
          failures = 0;
        }
        String msg = queue.poll(5, TimeUnit.SECONDS);
        if (msg == null) msg = "{\"type\":\"ping\"}";
        Socket s = socket;
        if (s == null) continue;
        s.getOutputStream().write((msg + "\n").getBytes("UTF-8"));
        s.getOutputStream().flush();
      } catch (InterruptedException e) {
        return;
      } catch (Throwable t) {
        close();
      }
    }
  }
}
