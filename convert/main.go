// Command convert turns the Markdown source of MDN Web Docs into the content
// folder of a Sarde site. MDN's text is not stored in this repository: check
// out github.com/mdn/content separately and pass its path with -mdn.
package main

import (
	"flag"
	"fmt"
	"hash/fnv"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

const mdnBase = "https://developer.mozilla.org/en-US/docs/"

// section maps a folder of files/en-us to a collection of the site.
type section struct{ name, dir, title string }

// web-api comes last: it is the largest section, and -max trims only it.
var sections = []section{
	{"javascript", "web/javascript", "JavaScript"},
	{"http", "web/http", "HTTP"},
	{"css", "web/css", "CSS"},
	{"html", "web/html", "HTML"},
	{"accessibility", "web/accessibility", "Accessibility"},
	{"svg", "web/svg", "SVG"},
	{"security", "web/security", "Security"},
	{"web-api", "web/api", "Web APIs"},
}

type page struct {
	src   string // path of index.md
	dir   string // folder relative to files/en-us, as in the source
	out   string // slug path relative to the content folder
	title string
	slug  string // MDN slug, as in its URLs
	body  string
}

func main() {
	mdn := flag.String("mdn", "", "path to a checkout of github.com/mdn/content")
	out := flag.String("out", "site/content", "content folder to write to")
	only := flag.String("sections", "", "comma-separated sections to convert (default: all)")
	max := flag.Int("max", 0, "maximum number of pages; whole interfaces are left out of web-api to stay under it (0: no maximum)")
	flag.Parse()
	if *mdn == "" {
		fail(fmt.Errorf("-mdn is required"))
	}

	chosen, err := chooseSections(*only)
	fail(err)
	root := filepath.Join(*mdn, "files", "en-us")
	var pages []*page
	for _, s := range chosen {
		ps, err := load(root, s)
		fail(err)
		if s.name == "web-api" && *max > 0 {
			ps = trim(ps, s.dir, *max-len(pages))
		}
		pages = append(pages, ps...)
	}
	if *max > 0 && len(pages) > *max {
		fail(fmt.Errorf("%d pages without web-api, more than -max %d: choose fewer -sections", len(pages), *max))
	}

	c := &converter{bySlug: map[string]string{}, unknown: map[string]int{}}
	for _, p := range pages {
		c.bySlug[strings.ToLower(p.slug)] = "/" + p.out + "/"
	}
	for _, s := range sections {
		fail(os.RemoveAll(filepath.Join(*out, s.name)))
	}
	fail(write(*out, pages, c))

	fmt.Printf("Wrote %d pages to %s\n", len(pages), *out)
	if len(c.unknown) > 0 {
		fmt.Println("Macros left as they are, by count:")
		for _, k := range byCount(c.unknown) {
			fmt.Printf("  %5d %s\n", c.unknown[k], k)
		}
	}
}

func chooseSections(only string) ([]section, error) {
	if only == "" {
		return sections, nil
	}
	want := map[string]bool{}
	for _, n := range strings.Split(only, ",") {
		want[strings.TrimSpace(n)] = true
	}
	var chosen []section
	for _, s := range sections {
		if want[s.name] {
			chosen = append(chosen, s)
			delete(want, s.name)
		}
	}
	for n := range want {
		return nil, fmt.Errorf("unknown section %q", n)
	}
	return chosen, nil
}

func load(root string, s section) ([]*page, error) {
	var pages []*page
	taken := map[string]string{}
	base := filepath.Join(root, filepath.FromSlash(s.dir))
	err := filepath.WalkDir(base, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || d.Name() != "index.md" {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(root, filepath.Dir(path))
		if err != nil {
			return err
		}
		p := &page{src: path, dir: filepath.ToSlash(rel)}
		text := strings.ReplaceAll(string(data), "\r\n", "\n")
		front, body, ok := strings.Cut(strings.TrimPrefix(text, "---\n"), "\n---\n")
		if !ok {
			return fmt.Errorf("%s: no frontmatter", path)
		}
		var meta struct{ Title, Slug string }
		if err := yaml.Unmarshal([]byte(front), &meta); err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		p.title, p.slug, p.body = meta.Title, meta.Slug, body

		parts := []string{s.name}
		if rest := strings.TrimPrefix(strings.TrimPrefix(p.dir, s.dir), "/"); rest != "" {
			for _, part := range strings.Split(rest, "/") {
				parts = append(parts, slugify(part))
			}
		} else {
			p.title = s.title
		}
		p.out = strings.Join(parts, "/")
		if prev, dup := taken[p.out]; dup {
			return fmt.Errorf("%s and %s both become %s", prev, p.dir, p.out)
		}
		taken[p.out] = p.dir
		pages = append(pages, p)
		return nil
	})
	sort.Slice(pages, func(i, j int) bool { return pages[i].out < pages[j].out })
	return pages, err
}

// trim keeps at most n pages. It keeps or drops a top-level folder (one
// interface with its members) as a whole, in an order that depends only on
// the folder's name, so a run with the same source gives the same pages.
func trim(pages []*page, dir string, n int) []*page {
	if len(pages) <= n {
		return pages
	}
	groups := map[string][]*page{}
	var kept []*page
	for _, p := range pages {
		rest := strings.TrimPrefix(strings.TrimPrefix(p.dir, dir), "/")
		if rest == "" {
			kept = append(kept, p)
			continue
		}
		top, _, _ := strings.Cut(rest, "/")
		groups[top] = append(groups[top], p)
	}
	names := make([]string, 0, len(groups))
	for name := range groups {
		names = append(names, name)
	}
	sort.Slice(names, func(i, j int) bool {
		a, b := hash(names[i]), hash(names[j])
		return a < b || (a == b && names[i] < names[j])
	})
	for _, name := range names {
		if len(kept)+len(groups[name]) <= n {
			kept = append(kept, groups[name]...)
		}
	}
	return kept
}

func write(out string, pages []*page, c *converter) error {
	parents := map[string]bool{}
	for _, p := range pages {
		for dir := parent(p.out); dir != ""; dir = parent(dir) {
			parents[dir] = true
		}
	}
	for _, p := range pages {
		file := p.out + ".md"
		if parents[p.out] || parent(p.out) == "" {
			file = p.out + "/_index.md"
		}
		front, err := yaml.Marshal(map[string]any{
			"title":  p.title,
			"params": map[string]any{"mdn_url": mdnBase + p.slug},
		})
		if err != nil {
			return err
		}
		path := filepath.Join(out, filepath.FromSlash(file))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return err
		}
		text := "---\n" + string(front) + "---\n\n" + c.convert(p.body)
		if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
			return err
		}
	}
	return nil
}

func parent(slugPath string) string {
	i := strings.LastIndex(slugPath, "/")
	if i < 0 {
		return ""
	}
	return slugPath[:i]
}

var notSlug = regexp.MustCompile(`[^a-z0-9]+`)

// slugify gives the URL form of an MDN folder name. "index" is the name of
// the page file itself, so a folder called that gets another name.
func slugify(name string) string {
	s := strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if s == "index" {
		return "index-page"
	}
	return s
}

// converter rewrites the body of a page.
type converter struct {
	bySlug  map[string]string // MDN slug in lower case to site URL
	unknown map[string]int
}

var (
	fenceRe   = regexp.MustCompile("^(\\s*(?:> ?)*\\s*(?:- )?)(`{3,}|~{3,})(.*)$")
	macroRe   = regexp.MustCompile(`\{\{\s*([A-Za-z_-]+)\s*(?:\(((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^"')])*)\))?\s*\}\}`)
	argRe     = regexp.MustCompile(`"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^,\s"']+)`)
	defRe     = regexp.MustCompile(`^(\s*(?:> ?)*\s*)- : `)
	imageRe   = regexp.MustCompile(`!\[[^\]]*\]\([^)]*\)`)
	imgTagRe  = regexp.MustCompile(`(?is)<img\b[^>]*>`)
	docLinkRe = regexp.MustCompile(`(\]\(|\]:\s*|href=")/en-US/([^)"#\s]*)(#[^)"\s]*)?`)
	headingRe = regexp.MustCompile(`^(#{1,6}) `)
	blankRe   = regexp.MustCompile(`\n{3,}`)
)

func (c *converter) convert(body string) string {
	var out, prose []string
	flush := func() {
		if len(prose) > 0 {
			out = append(out, c.prose(strings.Join(prose, "\n")))
			prose = nil
		}
	}
	fence, hidden := "", false
	for _, line := range strings.Split(body, "\n") {
		if fence != "" {
			if !hidden {
				out = append(out, line)
			}
			t := strings.TrimLeft(line, " >")
			if strings.HasPrefix(t, fence) && strings.Trim(t, fence[:1]+" ") == "" {
				fence = ""
			}
			continue
		}
		m := fenceRe.FindStringSubmatch(line)
		if m == nil {
			prose = append(prose, line)
			continue
		}
		flush()
		// The words after the language drive MDN's live samples. A "hidden"
		// block supports a sample and is not shown to readers.
		info := strings.Fields(m[3])
		fence, hidden = m[2], false
		lang := ""
		for i, w := range info {
			if i == 0 {
				lang = strings.TrimSuffix(w, "-nolint")
			} else if w == "hidden" {
				hidden = true
			}
		}
		if lang == "plain" {
			lang = "text"
		}
		if !hidden {
			out = append(out, m[1]+m[2]+lang)
		}
	}
	flush()
	text := dropEmptySections(strings.Join(out, "\n"))
	return strings.TrimSpace(blankRe.ReplaceAllString(text, "\n\n")) + "\n"
}

func (c *converter) prose(s string) string {
	s = macroRe.ReplaceAllStringFunc(s, func(m string) string {
		g := macroRe.FindStringSubmatch(m)
		return c.macro(m, strings.ToLower(g[1]), args(g[2]))
	})
	s = imgTagRe.ReplaceAllString(imageRe.ReplaceAllString(s, ""), "")
	s = strings.ReplaceAll(s, "> [!CALLOUT]", "> [!NOTE]")
	s = docLinkRe.ReplaceAllStringFunc(s, func(m string) string {
		g := docLinkRe.FindStringSubmatch(m)
		slug, isDoc := strings.CutPrefix(g[2], "docs/")
		if to, ok := c.bySlug[strings.ToLower(strings.TrimSuffix(slug, "/"))]; isDoc && ok {
			// Heading IDs are built differently, so a link goes to the page.
			return g[1] + to
		}
		return g[1] + "https://developer.mozilla.org/en-US/" + g[2] + g[3]
	})
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = defRe.ReplaceAllString(l, "$1- ")
	}
	return strings.Join(lines, "\n")
}

func args(s string) []string {
	var out []string
	for _, m := range argRe.FindAllStringSubmatch(s, -1) {
		v := m[1] + m[2] + m[3]
		out = append(out, strings.NewReplacer(`\"`, `"`, `\'`, `'`).Replace(v))
	}
	return out
}

// badges are macros MDN renders as a short label.
var badges = map[string]string{
	"optional_inline": "(optional)", "readonlyinline": "(read-only)",
	"experimental_inline": "(experimental)", "deprecated_inline": "(deprecated)",
	"non-standard_inline": "(non-standard)", "securecontext_inline": "(secure context)",
}

// dropped are macros that produce tables, demos, banners or navigation.
var dropped = map[string]bool{
	"compat": true, "specifications": true, "apiref": true, "embedlivesample": true,
	"availableinworkers": true, "securecontext_header": true, "seecompattable": true,
	"interactiveexample": true, "inheritancediagram": true, "csssyntax": true,
	"csssyntaxraw": true, "cssinfo": true, "webextexamples": true, "previousnext": true,
	"previousmenunext": true, "previousmenu": true, "nextmenu": true, "previous": true,
	"next": true, "defaultapisidebar": true, "svginfo": true, "js_property_attributes": true,
	"subpageswithsummaries": true, "listsubpages": true, "listsubpagesforsidebar": true,
	"embedghlivesample": true, "embedyoutube": true, "livesamplelink": true,
	"deprecated_header": true, "non-standard_header": true, "addonsidebar": true,
	"glossarydisambiguation": true, "quicklinkswithsubpages": true,
	"apilistalpha": true, "css_ref": true, "listgroups": true,
}

func (c *converter) macro(raw, name string, a []string) string {
	if label, ok := badges[name]; ok {
		return label
	}
	if dropped[name] {
		return ""
	}
	arg := func(i int) string {
		if i < len(a) {
			return a[i]
		}
		return ""
	}
	label := arg(1)
	if label == "" {
		label = arg(0)
	}
	switch name {
	case "domxref", "jsxref", "jsref", "webextapiref", "svgattr", "httpheader", "httpmethod", "csp", "httpstatus":
		if arg(1) == "" {
			label = strings.TrimPrefix(label, "Global_Objects/")
			label = strings.TrimPrefix(label, "Statements/")
			label = strings.TrimPrefix(label, "Operators/")
			label = strings.NewReplacer("/", ".", "_", " ").Replace(label)
		}
		return code(label)
	case "cssxref":
		if t := arg(0); arg(1) == "" && strings.HasPrefix(t, "&lt;") {
			label = strings.NewReplacer("&lt;", "<", "&gt;", ">").Replace(t)
		}
		return code(label)
	case "htmlelement", "svgelement", "mathmlelement":
		if arg(1) == "" {
			label = "<" + label + ">"
		}
		return code(label)
	case "glossary":
		return label
	case "rfc":
		if arg(1) != "" {
			return "RFC " + arg(0) + ": " + arg(1)
		}
		return "RFC " + arg(0)
	}
	c.unknown[name]++
	return raw
}

// code wraps a label in backticks, unless it holds some already.
func code(label string) string {
	if label == "" || strings.Contains(label, "`") {
		return label
	}
	return "`" + label + "`"
}

// dropEmptySections removes headings left without text, such as "Browser
// compatibility", whose content was a macro.
func dropEmptySections(s string) string {
	lines := strings.Split(s, "\n")
	drop := make([]bool, len(lines))
	next, fence := 7, "" // level of the heading that follows; 7 when text does
	inFence := make([]bool, len(lines))
	for i, l := range lines {
		m := fenceRe.FindStringSubmatch(l)
		switch {
		case fence != "":
			inFence[i] = true
			if t := strings.TrimLeft(l, " >"); strings.HasPrefix(t, fence) && strings.Trim(t, fence[:1]+" ") == "" {
				fence = ""
			}
		case m != nil:
			inFence[i], fence = true, m[2]
		}
	}
	next = 0 // the end of the page closes every section
	for i := len(lines) - 1; i >= 0; i-- {
		if strings.TrimSpace(lines[i]) == "" {
			continue
		}
		m := headingRe.FindStringSubmatch(lines[i])
		if m == nil || inFence[i] {
			next = 7
			continue
		}
		if next <= len(m[1]) {
			drop[i] = true
			continue
		}
		next = len(m[1])
	}
	kept := lines[:0:0]
	for i, l := range lines {
		if !drop[i] {
			kept = append(kept, l)
		}
	}
	return strings.Join(kept, "\n")
}

func hash(s string) uint64 {
	h := fnv.New64a()
	h.Write([]byte(s))
	return h.Sum64()
}

func byCount(m map[string]int) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		return m[keys[i]] > m[keys[j]] || (m[keys[i]] == m[keys[j]] && keys[i] < keys[j])
	})
	return keys
}

func fail(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "convert:", err)
		os.Exit(1)
	}
}
