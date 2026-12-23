import { exec, home } from "herdr";
import { readFrom } from "./database.js";

const longestRead = 15000;

const readNames = readFrom(":memory:");

const readPlaces = String.raw`
  use Cwd "realpath";
  alarm 10;
  my ($home, $folder, $markers, @sources) = @ARGV;
  my $bot = realpath($folder) // exit 1;
  $home = realpath($home) // $home;
  my $above = sub { my $path = shift; $path =~ s{/[^/]*$}{}; $path };
  my (@parents, $root);
  for (my $path = $bot; $path ne ""; $path = $above->($path)) {
    $root //= $path if grep { -e "$path/$_" } split /,/, $markers;
    push @parents, $path if $path ne $bot;
  }
  $root //= $bot;
  my ($main, $linked) = ($root, 0);
  if (-f "$root/.git" && open my $link, "<", "$root/.git") {
    my $target = (<$link> // "") =~ /^gitdir:\s*(.+?)\s*$/ ? $1 : "";
    $target = "$root/$target" if $target !~ m{^/};
    $linked = $target =~ m{/worktrees/[^/]+$} ? 1 : 0;
    $main = realpath($1) // $root if $target =~ m{^(.+)/\.git/worktrees/[^/]+$};
  }
  my %folders = (
    home => [$home],
    bot => [$bot],
    root => [grep { $_ ne $bot && $_ ne $home } $main],
    repository => [grep { $bot ne $root && ($_ eq $root || index($_, "$root/") == 0) } @parents],
    parents => [grep { index($_, "$home/") == 0 } @parents],
    system => [""],
  );
  sub isMissing { $! == 2 || $! == 20 }
  sub show { print join("\t", map { s/[\t\r\n]/ /gr } @_), "\n" }
  sub flags {
    my $path = shift;
    open my $file, "<", $path or return ("unread", "");
    read $file, my $text, 65536;
    my ($header) = $text =~ /\A(?:\xef\xbb\xbf)?---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\z)/s or return ("unnamed", "");
    my ($triggers) = $header =~ /^triggers:(.*(?:\r?\n[\s-].*)*)/m;
    my ($name) = $header =~ /^name:[ \t]*["']?([A-Za-z0-9][\w-]*)["']?[ \t]*$/m;
    return (join(",",
      (defined $name && $header =~ /^description:[ \t]*\S/m ? () : "unnamed"),
      ($header =~ /^disable-model-invocation:\s*["']?true\b/mi ? "manual" : ()),
      ($header =~ /^disable-model-invocation:\s*["']?(?:yes|on|1)\b/mi ? ("manual-word", "word") : ()),
      ($header =~ /^enabled:\s*["']?false\b/mi ? "disabled" : ()),
      ($header =~ /^enabled:\s*["']?(?:no|off|0)\b/mi ? "word" : ()),
      (defined $triggers && $triggers !~ /\bmodel\b/ ? "untriggered" : ())), $name // "");
  }
  my %seen;
  sub skills {
    my ($id, $path, $depth) = @_;
    my ($disk, $number) = stat $path;
    return if defined $number && $seen{"$id $disk $number"}++;
    opendir my $folder, $path or return isMissing() ? () : show("problem", $id, $path);
    for my $name (sort grep { !/^\./ } readdir $folder) {
      my $skill = "$path/$name/SKILL.md";
      my $manifest = "$path/$name/.claude-plugin/plugin.json";
      show("manifest", $id, $manifest, $name) if -f $manifest && -s _ <= 1024 * 1024;
      if (-f $skill) { show("skill", $id, $name, flags($skill)); next }
      skills($id, "$path/$name", $depth - 1) if $depth > 1 && -d "$path/$name";
    }
  }
  sub file {
    my ($id, $path) = @_;
    my @found = stat $path;
    return isMissing() ? () : show("problem", $id, $path) if !@found;
    show(-f _ && $found[7] <= 20 * 1024 * 1024 ? "file" : "problem", $id, $path);
  }
  show("place", $bot, $root, $linked, $main eq $root ? 0 : 1);
  show("parent", $_) for @parents;
  for my $source (@sources) {
    my ($kind, $id, $base, $path, $depth) = split /\|/, $source;
    $kind eq "skills" ? skills($id, "$_/$path", $depth) : file($id, "$_/$path") for @{$folders{$base}};
  }`;

const lists = ["disabledMcpServers", "disabledMcpjsonServers", "enabledMcpjsonServers", "disabledSkills"];
const switches = { enableAllProjectMcpServers: "$.enableAllProjectMcpServers", disableClaudeAiConnectors: "$.disableClaudeAiConnectors", syncClaudeAiSkills: "$.syncClaudeAiSkills", hasTrustDialogAccepted: "$.hasTrustDialogAccepted", importsClaude: "$.read_config_from.claude" };

const inForms = (texts) => JSON.stringify([...new Set(texts.flatMap((text) => [text, text.normalize("NFC"), text.normalize("NFD")]))]);

const readFields = (files, manifests, projects, parents, skills) => readNames`
  create temp table files as
    select json_extract(value, '$[0]') as source, json_extract(value, '$[1]') as path, cast(readfile(json_extract(value, '$[1]')) as text) as body from json_each(${JSON.stringify(files)});
  update files set body = null where not coalesce(case when source like 'devin-%' then json_error_position(body) = 0 else json_valid(body) end, 0);
  update files set body = null where json_type(body) <> 'object' or coalesce(json_type(body, '$.mcpServers'), 'object') <> 'object' or (source = 'installed' and coalesce(json_type(body, '$.plugins'), '') <> 'object');
  create temp table parts as
    select source, body from files where body is not null
    union all select 'project', project.value from files, json_each(body, '$.projects') as project
      where source = 'state' and json_type(body, '$.projects') = 'object' and project.type = 'object' and project.key in (select value from json_each(${inForms(projects)}));
  create temp table servers as
    select source, key as name, case when type <> 'object' then 'odd' when json_type(value, '$.disabled') = 'true' then 'off'
      when json_type(value, '$.command') = 'text' and coalesce(json_extract(value, '$.type'), 'stdio') = 'stdio' then 'on'
      when json_type(value, '$.url') = 'text' and json_extract(value, '$.type') in ('http', 'sse') then 'on'
      when json_type(value, '$.url') = 'text' and json_extract(value, '$.type') in ('streamable-http', 'ws') then 'other'
      when json_type(value, '$.url') = 'text' and json_type(value, '$.type') is null then 'untyped' else 'odd' end as value
    from parts, json_each(body, '$.mcpServers') where json_type(body, '$.mcpServers') = 'object';
  create temp table plugins as
    select 'plugin' as kind, source, plugin.key as name, plugin.type as value from parts, json_each(body, '$.enabledPlugins') as plugin
      where json_type(body, '$.enabledPlugins') = 'object' and plugin.type in ('true', 'false')
    union all select 'installed', source, plugin.key, exists (select 1 from json_each(case plugin.type when 'array' then plugin.value else '[]' end) as copy where case copy.type when 'object' then json_extract(copy.value, '$.scope') end = 'user')
      from parts, json_each(body, '$.plugins') as plugin where source = 'installed';
  delete from plugins where name not like '_%@_%' or name glob '*[^A-Za-z0-9._@/-]*' or (name glob '*/*' and (name not glob '@[^@/]*/[^@/]*@*' or name glob '*/*/*' or name glob '@*@*/*'));
  create temp table manifests as
    select json_extract(value, '$[0]') as source, json_extract(value, '$[2]') as folder, cast(readfile(json_extract(value, '$[1]')) as text) as name from json_each(${JSON.stringify(manifests)});
  update manifests set name = case when json_valid(name) then case json_type(name, '$.name') when 'text' then json_extract(name, '$.name') end end;
  update manifests set name = case when name <> '' and name not glob '*[^A-Za-z0-9._-]*' then name || '@skills-dir' end;
  create temp table skills as select lower(value) as name from json_each(${inForms(skills)});
  select 'problem' as kind, source as id, path as name, null as value from files where body is null
  union all select 'server', source, name, value from servers
  union all select list.value, source, item.value, null from parts, json_each(${JSON.stringify(lists)}) as list, json_each(body, '$.' || list.value) as item
    where json_type(body, '$.' || list.value) = 'array' and item.type = 'text'
      and (item.value in (select name from servers) or lower(item.value) in (select name from skills) or (list.value = 'disabledMcpServers' and item.value like 'claude.ai _%'))
  union all select 'denied', source, json_extract(body, rule.fullkey || '.serverName'), null from parts, json_each(body, '$.deniedMcpServers') as rule
    where json_type(body, '$.deniedMcpServers') = 'array' and json_type(body, rule.fullkey || '.serverName') = 'text'
      and (json_extract(body, rule.fullkey || '.serverName') in (select name from servers) or json_extract(body, rule.fullkey || '.serverName') like 'claude.ai _%')
  union all select 'rules', source, null, null from parts where json_type(body, '$.allowedMcpServers') is not null
    or exists (select 1 from json_each(body, '$.deniedMcpServers') as rule where coalesce(json_type(body, rule.fullkey || '.serverName'), '') <> 'text')
  union all select 'switch', 'parent', 'hasTrustDialogAccepted', 'true' from files, json_each(body, '$.projects') as project
    where source = 'state' and json_type(body, '$.projects') = 'object' and project.key in (select value from json_each(${inForms(parents)}))
      and case project.type when 'object' then json_type(project.value, '$.hasTrustDialogAccepted') end = 'true'
  union all select 'switch', source, switch.key, json_type(body, switch.value) from parts, json_each(${JSON.stringify(switches)}) as switch where json_type(body, switch.value) in ('true', 'false')
  union all select 'override', source, override.key, override.value from parts, json_each(body, '$.skillOverrides') as override
    where json_type(body, '$.skillOverrides') = 'object' and lower(override.key) in (select name from skills) and override.value in ('on', 'name-only', 'user-invocable-only', 'off')
  union all select kind, source, name, value from plugins
  union all select 'manifest', source, name, folder from manifests`;

async function readFolders(folder, sources, markers) {
  const { code, stdout } = await exec("perl", ["-e", readPlaces, home(), folder, markers.join(","), ...sources.map((source) => source.join("|"))], { timeout: longestRead });
  if (code !== 0) throw new Error("The folders couldn't be read");
  return stdout.split("\n").filter(Boolean).map((line) => line.split("\t"));
}

export async function readToolFiles(folder, sources, markers) {
  const lines = await readFolders(folder, sources, markers);
  const ofKind = (wanted) => lines.filter(([kind]) => kind === wanted).map(([, ...values]) => values);
  const [[bot, root, linked, isMainFound]] = ofKind("place");
  const skills = ofKind("skill").map(([id, name, flags, declared]) => ({ id, name, declared: declared || null, flags: flags ? flags.split(",") : [] }));
  const files = ofKind("file");
  const manifests = ofKind("manifest");
  const fields = files.length + manifests.length ? await readFields(files, manifests, [bot], ["/", ...ofKind("parent").map(([path]) => path)], skills.flatMap(({ name, declared }) => [name, declared ?? name])) : [];
  const fieldsOf = (wanted) => fields.filter(({ kind }) => kind === wanted).map(({ id, name, value }) => ({ id, name, value }));
  return {
    isNested: bot !== root || linked === "1",
    isMainMissing: linked === "1" && isMainFound !== "1",
    found: files.map(([id]) => id),
    problems: [...ofKind("problem").map(([id, name]) => ({ id, name })), ...fieldsOf("problem").map(({ id, name }) => ({ id, name }))],
    skills,
    pluginFolders: fieldsOf("manifest").map(({ id, name, value }) => ({ id, name: name ?? value })),
    fieldsOf,
  };
}
