# The only tools that a review gives to a coding tool, as an MCP server on its standard input and
# output: list, search and read files in the folders named as arguments. It changes nothing, runs
# nothing, and follows no link out of those folders. Core Perl only, as machines have little else.
use strict;
use Cwd qw(abs_path);

my @roots = map { abs_path($_) // die "No folder $_\n" } @ARGV;
my ($mostFiles, $mostMatches, $mostLines, $mostBytes, $longestLine, $longestSearch) = (1000, 200, 1500, 100_000, 500, 20);
binmode STDIN; binmode STDOUT; $| = 1;

# JSON, as far as MCP needs it.
my %short = (b => "\b", f => "\f", n => "\n", r => "\r", t => "\t", '"' => '"', '\\' => '\\', '/' => '/');
sub fromJson {
  my ($text) = @_;
  $$text =~ /\G\s*/gc;
  if ($$text =~ /\G\{\s*/gc) {
    my %object;
    until ($$text =~ /\G\s*\}/gc) {
      my $key = fromJson($text); $$text =~ /\G\s*:/gc or die "bad JSON\n";
      $object{$key} = fromJson($text); $$text =~ /\G\s*,/gc;
    }
    return \%object;
  }
  if ($$text =~ /\G\[\s*/gc) {
    my @list;
    until ($$text =~ /\G\s*\]/gc) { push @list, fromJson($text); $$text =~ /\G\s*,/gc; }
    return \@list;
  }
  if ($$text =~ /\G"((?:[^"\\]++|\\.)*+)"/gcs) {
    my $string = $1;
    $string =~ s{\\u([dD][89abAB]..)\\u([dD][c-fC-F]..)|\\u(....)|\\(.)}{
      defined $4 ? $short{$4} // $4
      : utf8Of(defined $3 ? hex $3 : 0x10000 + ((hex($1) - 0xD800) << 10) + hex($2) - 0xDC00)
    }ge;
    return $string;
  }
  return $1 if $$text =~ /\G(-?\d[\d.eE+-]*)/gc;
  return $1 eq 'true' ? 1 : $1 eq 'false' ? 0 : undef if $$text =~ /\G(true|false|null)/gc;
  die "bad JSON\n";
}
sub utf8Of { my $character = chr shift; utf8::encode($character); return $character }
sub quoted {
  my ($string) = @_;
  # Bytes that are no UTF-8 are shown as Latin-1.
  utf8::decode($string); utf8::encode($string);
  $string =~ s/([\x00-\x1f"\\\x7f])/sprintf '\\u%04x', ord $1/ge;
  return "\"$string\"";
}

# The path without links, when it is inside one of the folders and not in a `.git`.
sub locate {
  my ($path) = @_;
  $path = '.' unless defined $path && length $path;
  $path = "$roots[0]/$path" unless $path =~ m{^/};
  my $found = abs_path($path);
  die "There is no $path.\n" unless defined $found && -e $found;
  for my $root (@roots) {
    next unless $found eq $root || index($found, "$root/") == 0;
    die "That is git's own folder.\n" if substr($found, length $root) =~ m{^/\.git(?:/|$)};
    return $found;
  }
  die "This is outside of what a review can read.\n";
}
sub shown { my ($path) = @_; return $path eq $roots[0] ? '.' : $path =~ m{^\Q$roots[0]\E/(.*)}s ? $1 : $path }

# Calls back with each file below a folder, by name, until it answers false. Links are not followed.
sub walk {
  my ($folder, $visit) = @_;
  opendir my $handle, $folder or return 1;
  my @names = sort grep { !/^\.{1,2}$/ && $_ ne '.git' } readdir $handle;
  closedir $handle;
  for my $path (map { "$folder/$_" } @names) {
    next if -l $path;
    if (-d _) { walk($path, $visit) or return 0 } elsif (-f _) { $visit->($path) or return 0 }
  }
  return 1;
}
sub filesOf { my ($path, $visit) = @_; -d $path ? walk($path, $visit) : $visit->($path) }

sub matcherOf {
  my ($glob) = @_;
  return sub { 1 } unless defined $glob && length $glob;
  my $expression = join '', map {
    $_ eq '**/' ? '(?:.*/)?' : $_ eq '**' ? '.*' : $_ eq '*' ? '[^/]*' : $_ eq '?' ? '[^/]' : quotemeta
  } $glob =~ m{(\*\*/|\*\*|\*|\?|[^*?]+)}g;
  my $wholePath = $glob =~ m{/};
  return sub { my ($path) = @_; $path =~ s{.*/}{} unless $wholePath; $path =~ /^$expression$/s };
}

my %answer = (
  list_files => sub {
    my ($given) = @_;
    my ($folder, $matches, @found) = (locate($given->{path}), matcherOf($given->{glob}));
    my $all = filesOf($folder, sub {
      push @found, shown($_[0]) if $matches->(shown($_[0]));
      return @found <= $mostFiles;
    });
    pop @found unless $all;
    return join("\n", @found) . ($all ? '' : "\n(There are more. Name a folder or a glob.)") if @found;
    return 'No files.';
  },
  search_files => sub {
    my ($given) = @_;
    my $pattern = $given->{pattern} // '';
    die "Name a pattern.\n" unless length $pattern;
    my $expression = eval { $given->{ignoreCase} ? qr/$pattern/i : qr/$pattern/ } or die "This is no regular expression.\n";
    my ($from, $matches, @found) = (locate($given->{path}), matcherOf($given->{glob}));
    my $all = filesOf($from, sub {
      my ($path) = @_;
      return 1 if !$matches->(shown($path)) || -B $path;
      open my $file, '<:raw', $path or return 1;
      while (my $line = <$file>) {
        next unless $line =~ $expression;
        $line =~ s/\r?\n\z//;
        push @found, shown($path) . ":$.: " . substr($line, 0, $longestLine);
        last if @found > $mostMatches;
      }
      close $file;
      return @found <= $mostMatches;
    });
    pop @found unless $all;
    return join("\n", @found) . ($all ? '' : "\n(There are more. Name a folder or a glob.)") if @found;
    return 'Nothing found.';
  },
  read_file => sub {
    my ($given) = @_;
    my $path = locate($given->{path});
    die "This is a folder. List its files instead.\n" if -d $path;
    die "This is not a file.\n" unless -f $path;
    die "This is not a text file.\n" if -s $path && -B $path;
    my $start = $given->{start} && $given->{start} > 1 ? int $given->{start} : 1;
    my $end = $given->{end} ? int $given->{end} : $start + $mostLines - 1;
    open my $file, '<:raw', $path or die "This file can't be read.\n";
    my ($text, $more) = ('', 0);
    while (my $line = <$file>) {
      next if $. < $start;
      last if $. > $end;
      if ($. >= $start + $mostLines || length($text) + length($line) > $mostBytes) { $more = $.; last }
      $text .= "$.\t$line";
    }
    close $file;
    return length $text || $more ? $text . ($more ? "\n(Continue from line $more.)" : '') : 'Nothing on these lines.';
  },
);

my $inCheckout = 'Relative to the checkout, or the full path of a file that you were given';
my $path = qq("path":{"type":"string","description":"$inCheckout"});
my $glob = '"glob":{"type":"string","description":"Such as *.ts or src/**/*.ts"}';
my @tools = map {
  my ($name, $about, $properties, $required) = @$_;
  qq({"name":"$name","description":"$about","annotations":{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false},"inputSchema":{"type":"object","additionalProperties":false,"properties":{$properties},"required":[$required]}})
} (
  ['list_files', 'Lists the files in a folder and the folders in it.', "$path,$glob", ''],
  ['search_files', 'Searches files line by line for a Perl regular expression.',
    qq("pattern":{"type":"string"},$path,$glob,"ignoreCase":{"type":"boolean"}), '"pattern"'],
  ['read_file', 'Reads a text file with its line numbers.',
    qq($path,"start":{"type":"integer","description":"First line"},"end":{"type":"integer","description":"Last line"}), '"path"'],
);

sub respond { my ($id, $rest) = @_; print qq({"jsonrpc":"2.0","id":$id,$rest}\n) }

while (my $line = <STDIN>) {
  my $message = eval { fromJson(\$line) };
  next unless ref $message eq 'HASH' && defined $message->{id} && defined $message->{method};
  my $id = $message->{id} =~ /^\d+$/ ? $message->{id} : quoted($message->{id});
  my ($method, $given) = ($message->{method}, $message->{params});
  if ($method eq 'initialize') {
    my $version = quoted($given->{protocolVersion} // '2025-06-18');
    respond($id, qq("result":{"protocolVersion":$version,"capabilities":{"tools":{}},"serverInfo":{"name":"code","version":"1"}}));
  } elsif ($method eq 'ping') {
    respond($id, '"result":{}');
  } elsif ($method eq 'tools/list') {
    respond($id, '"result":{"tools":[' . join(',', @tools) . ']}');
  } elsif ($method eq 'tools/call') {
    my $use = $answer{$given->{name} // ''};
    my $text = eval {
      local $SIG{ALRM} = sub { die "This took too long. Use a simpler pattern or name a folder.\n" };
      alarm $longestSearch;
      my $result = $use ? $use->(ref $given->{arguments} eq 'HASH' ? $given->{arguments} : {}) : die "There is no such tool.\n";
      alarm 0;
      $result;
    };
    my $failed = defined $text ? 'false' : 'true';
    alarm 0;
    $text //= $@;
    respond($id, qq("result":{"content":[{"type":"text","text":${\ quoted($text)}}],"isError":$failed}));
  } else {
    respond($id, '"error":{"code":-32601,"message":"Not supported"}');
  }
}
