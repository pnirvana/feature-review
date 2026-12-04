# Static analysis: run the analysers, leave their SARIF for fr

The CI's Sonar judges whole files; the reviewer needs what this change brings in. You
run the analysers each service's build or tools allow, in a copy (hard rule 1), and
leave their reports as SARIF in the feature directory. fr shows their issues under the
changed lines (the *analysis* layer, `f 7`) and warns in `fr check` when a service with
changed code has no report, or one older than the code.

Start it early (step 1): it runs while you read, and its issues are evidence for step 2.

## Where the reports go

```sh
O=<dir>/.feature-review/analysis/<worktree>     # one folder per worktree (service)
rm -rf "$O"; mkdir -p "$O"
```

Any `*.sarif` or `*.json` SARIF file in it (or one folder down: a module's) is read. The
paths inside are your copy's: fr matches them to the change's files by their end. This
folder and `annotations.json` are the only things you write in the feature directory.

## Per kind of code

Run each that applies; each is optional. A tool missing, a build that does not compile,
a plugin the mirror does not have: note it, go on, and say so in your done message (fr
check warns about the services left without a report; that warning is then explained).

**Java / Kotlin with Maven** (in the copy `$C`; the plugins come from the Maven mirror).
Use the repository's Maven wrapper when it has one (`mvnw`, with `.mvn/wrapper/`): it
pins the Maven version the build expects. Only without it, the installed `mvn`:

```sh
cd "$C"
if [ -x ./mvnw ]; then MVN=./mvnw; elif [ -f ./mvnw ]; then MVN="sh ./mvnw"; else MVN=mvn; fi
$MVN -B -q -DskipTests compile \
  com.github.spotbugs:spotbugs-maven-plugin:spotbugs \
  -Dspotbugs.sarifOutput=true -Dspotbugs.sarifFullPath=true \
  -Dspotbugs.effort=Max -Dspotbugs.threshold=Medium -Dspotbugs.failOnError=false
# PMD only where the build configures it (its rules); its defaults are style, not defects
grep -rlq --include=pom.xml maven-pmd-plugin . && $MVN -B -q pmd:pmd -Dformat=net.sourceforge.pmd.renderers.SarifRenderer
find . -path '*/target/*' \( -name 'spotbugsSarif.json' -o -name '*.sarif' -o -name '*.sarif.json' \) | while read -r f; do
  m=$(dirname "${f#./}"); m=${m%target*}; m=${m%/}      # the module: core/target/x → core
  cp "$f" "$O/$(echo "${m:-root}" | tr / _)-$(basename "$f")"
done
```

- The wrapper downloads the Maven version it pins on first use; if that fails (no access
  to where it downloads from), use `mvn`, and say so in your done message.
- SpotBugs needs compiled classes: `compile` first (a multi-module build: from the top).
- Security checks: FindSecBugs is a SpotBugs plugin; to use it, add it in the copy's pom
  (the spotbugs plugin's `<plugins>`: `com.h3xstream.findsecbugs:findsecbugs-plugin`).
  The copy is yours to change; the worktree never.
- PMD: run only with the service's own configuration (`pmd:pmd` picks up the pom's
  rule sets). Without one, the plugin's defaults are code style, and no rule set can be
  given on the command line: skip it. The format is the renderer's class name (the
  plugin takes no `sarif` name); the report is `target/pmd.sarif.json`. Errors such as
  "Unsupported class file major version" mean PMD is older than the JDK: its type
  checks are off, the rest still runs.
- SpotBugs is the one that finds defects (a string compared with `==`, a null path, an
  ignored result): run it on every Maven service. Its warnings about "final field
  mutated reflectively" are the JDK's, not the code's.
- Gradle: only what the build applies (`spotbugsMain`, `pmdMain` with SARIF reports
  enabled); don't add plugins to a Gradle build.

**Python:** `ruff check --output-format sarif -o "$O/ruff.sarif" .` (where ruff is
available; the project's `pyproject.toml` rules apply).

**Helm, Kubernetes:** `kube-linter lint --format sarif <chart or manifests> > "$O/kube-linter.sarif"`.

**Ansible:** `ansible-lint --sarif-file "$O/ansible-lint.sarif" <playbooks>`.

**Other analysers** the service already uses, if they write SARIF: the same, into `$O`.
None that needs the internet (Semgrep's registry rules): the work machine has none.

## What to do with the issues

They are on screen under their line already: don't repeat them (hard rule 6). The
**errors** (the level an analyser gives its serious issues: SpotBugs' "scary" bugs) are
also listed in the reviewer's *To check*, until a finding of yours cites their line.
So judge every error:

- real: a finding at that line, saying what makes it real and what it breaks, with its
  severity and `found_by` naming the analyser and rule;
- a false alarm: a finding at that line at `low`, saying why it is safe (kind
  `false-alarm`), so the reviewer need not work it out again.

Warnings and notes stay under their line only: a finding only for one that is a real
defect and matters more than its label says (a null path a caller reaches, a resource
leak in a loop). The rest: nothing; the CI's gate judges the files.

In a re-review, run it again for the round: the reports of the round before are older
than the code (`fr check` says so).
