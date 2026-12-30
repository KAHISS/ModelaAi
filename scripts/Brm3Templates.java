import controlador.*;
import controlador.apoios.GuardaPadraoBrM;
import desenho.formas.Forma;
import desenho.preAnyDiagrama.PreTexto;
import diagramas.conceitual.*;
import diagramas.logico.*;
import java.awt.*;
import java.io.*;
import java.nio.file.*;
import java.util.Base64;
import java.util.zip.GZIPOutputStream;

/**
 * Gera src/lib/brm3/templates.ts: um diagrama de cada tipo, com um objeto de cada forma, gravado
 * pelo próprio brModelo. A exportação para .brM3 copia esses objetos.
 *
 *   java -Djava.awt.headless=true -cp brModelo.jar scripts/Brm3Templates.java src/lib/brm3/templates.ts
 */
public class Brm3Templates {
  static String encode(Diagrama d) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ObjectOutputStream out = new ObjectOutputStream(new GZIPOutputStream(bytes))) {
      out.writeObject(new GuardaPadraoBrM(d));
    }
    return Base64.getEncoder().encodeToString(bytes.toByteArray());
  }

  static void link(Diagrama d, Forma a, Forma b) {
    Ligacao l = new Ligacao(d);
    l.FormasALigar = new Forma[] {a, b};
    l.Inicie(0, new Point(b.getLeft() + 3, b.getTop() + b.getHeight() / 2), new Point(a.getLeft() + a.getWidth() - 3, a.getTop() + a.getHeight() / 2));
    l.Ligar();
  }

  static void note(Diagrama d) {
    Texto t = new Texto(d, "Texto");
    t.setTipo(PreTexto.TipoTexto.tpNota);
    t.SetBounds(700, 300, 120, 58);
  }

  static Diagrama conceptual(Editor e) {
    DiagramaConceitual d = new DiagramaConceitual(e);
    Entidade entity = new Entidade(d, "Entidade");
    entity.SetBounds(400, 100, 120, 58);
    Relacionamento rel = new Relacionamento(d, "Relacionamento");
    rel.SetBounds(600, 100, 120, 58);
    link(d, entity, rel);
    new EntidadeAssociativa(d, "EntidadeAssociativa").SetBounds(400, 300, 120, 68);
    new Atributo(d, "Atributo").SetBounds(560, 220, 90, 14);
    new Especializacao(d, "Especializacao").SetBounds(430, 400, 50, 30);
    new Uniao(d, "Uniao").SetBounds(530, 400, 50, 30);
    note(d);
    return d;
  }

  static Diagrama logical(Editor e) {
    DiagramaLogico d = new DiagramaLogico(e);
    Tabela a = new Tabela(d, "Tabela");
    a.SetBounds(400, 100, 160, 100);
    Tabela b = new Tabela(d, "Tabela");
    b.SetBounds(700, 100, 160, 100);
    new Campo(a).setKey(true);
    LogicoLinha l = new LogicoLinha(d);
    l.FormasALigar = new Forma[] {a, b};
    l.SuperInicie(0, new Point(702, 150), new Point(558, 150));
    l.Ligar();
    note(d);
    return d;
  }

  public static void main(String[] args) throws Exception {
    Editor e = new Editor();
    String out = "/** Diagramas gravados pelo brModelo (gzip em base64). Gerado por scripts/Brm3Templates.java. */\n"
        + "export const CONCEPTUAL = \"" + encode(conceptual(e)) + "\";\n"
        + "export const LOGICAL = \"" + encode(logical(e)) + "\";\n";
    Files.writeString(Path.of(args[0]), out);
    System.exit(0);
  }
}
