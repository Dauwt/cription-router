package api

import (
	"bytes"
	"html/template"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// The page a provider's sign-in redirects back to (Claude, Codex, Antigravity, Devin).
// It replaces the inherited plain "Authentication successful!" page, which also claimed
// success when the provider reported an error. The router still finishes the token
// exchange in the background; the Cription Router UI tracks that result.

type oauthCallbackOutcome int

const (
	oauthCallbackReceived oauthCallbackOutcome = iota
	oauthCallbackFailed
	oauthCallbackIncomplete
)

var oauthProviderNames = map[string]string{
	"anthropic":   "Claude Code",
	"codex":       "Codex",
	"antigravity": "Antigravity",
	"devin":       "Devin",
}

type oauthCallbackView struct {
	Title     string
	Heading   string
	Italic    string
	Message   string
	Detail    string
	Tone      string
	AutoClose bool
}

func newOAuthCallbackView(provider string, outcome oauthCallbackOutcome, providerError string) oauthCallbackView {
	name := oauthProviderNames[provider]
	if name == "" {
		name = "the provider"
	}
	switch outcome {
	case oauthCallbackFailed:
		detail := strings.TrimSpace(providerError)
		message := "Return to Cription Router and try connecting again."
		if strings.EqualFold(detail, "access_denied") {
			message = "The sign-in was cancelled. Return to Cription Router if you want to try again."
			detail = ""
		}
		return oauthCallbackView{Title: "Sign-in didn't finish", Heading: "Sign-in didn't", Italic: "finish", Message: message, Detail: detail, Tone: "warn"}
	case oauthCallbackIncomplete:
		return oauthCallbackView{
			Title:   "Sign-in link incomplete",
			Heading: "This link is",
			Italic:  "incomplete",
			Message: "It's missing the details " + name + " normally sends back, or it has expired. Start the connection again from Cription Router.",
			Tone:    "warn",
		}
	default:
		return oauthCallbackView{
			Title:     "Signed in",
			Heading:   "You're",
			Italic:    "signed in",
			Message:   "Cription Router is finishing setting up your " + name + " account. Head back to it; this tab closes by itself.",
			Tone:      "ok",
			AutoClose: true,
		}
	}
}

var oauthCallbackTemplate = template.Must(template.New("callback").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>{{.Title}} · Cription Router</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#161814;color:#ecebe4;
 font:15px/1.55 "Inter Variable",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:420px;animation:rise .24s cubic-bezier(.2,.8,.2,1)}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
h1{margin:30px 0 10px;font:400 34px/1.15 "Source Serif 4 Variable","Iowan Old Style","Charter",Georgia,serif;letter-spacing:-.01em}
h1 i{font-style:italic;color:{{if eq .Tone "ok"}}#a3b18a{{else}}#d6a24a{{end}}}
p{color:#a3a69a}
.detail{margin-top:14px;padding:10px 12px;border-radius:8px;background:#1e211c;color:#ecebe4;font:13px ui-monospace,"SF Mono",Menlo,monospace;overflow-wrap:anywhere}
.actions{margin-top:26px;display:flex;align-items:center;gap:14px}
button{font-weight:500;font-size:14px;font-family:inherit;border:0;border-radius:8px;padding:9px 15px;background:#dc6446;color:#1b120e;cursor:pointer}
button:hover{background:#e5765a}
.count{font-size:13px;color:#6f7368}
@media (prefers-reduced-motion:reduce){main{animation:none}}
</style></head>
<body><main>
<svg width="40" height="40" viewBox="75 75 350 350" aria-hidden="true"><defs><clipPath id="c"><path d="M155 75H345A80 80 0 0 1 425 155V345A80 80 0 0 1 345 425H155A80 80 0 0 1 75 345V155A80 80 0 0 1 155 75Z"/></clipPath></defs><g clip-path="url(#c)"><path d="M0 141.469H220.024L362.688 284.133H500V334.133H363.608L217.11 500H150.41L318.04 310.195L199.314 191.469H0Z" fill="#ecebe4" stroke="#ecebe4" stroke-width="6"/><path d="M0 0H500V284.133H362.688L220.024 141.469H0Z" fill="#30352c"/><path d="M0 191.469H199.314L318.04 310.195L150.41 500H0Z" fill="#dc6446"/><path d="M500 334.133H363.608L217.11 500H500Z" fill="#30352c"/></g></svg>
<h1>{{.Heading}} <i>{{.Italic}}</i>.</h1>
<p>{{.Message}}</p>
{{if .Detail}}<div class="detail">{{.Detail}}</div>{{end}}
<div class="actions"><button type="button" onclick="window.close()">Close this tab</button>{{if .AutoClose}}<span class="count" id="count">Closing in 5 s</span>{{end}}</div>
</main>
{{if .AutoClose}}<script>
(function(){var n=5,el=document.getElementById("count");var t=setInterval(function(){n--;if(n<=0){clearInterval(t);window.close();el.textContent="You can close this tab.";return}el.textContent="Closing in "+n+" s"},1000)})();
</script>{{end}}
</body></html>`))

// writeOAuthCallbackPage renders the styled callback page. Untrusted query text (the provider's
// error description) is escaped by html/template.
func writeOAuthCallbackPage(c *gin.Context, status int, provider string, outcome oauthCallbackOutcome, providerError string) {
	var buf bytes.Buffer
	if err := oauthCallbackTemplate.Execute(&buf, newOAuthCallbackView(provider, outcome, providerError)); err != nil {
		c.String(http.StatusInternalServerError, "Sign-in page failed to render.")
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	c.Data(status, "text/html; charset=utf-8", buf.Bytes())
}

// oauthCallbackOutcomeFor classifies a provider redirect from its query parameters.
func oauthCallbackOutcomeFor(code, providerError string) oauthCallbackOutcome {
	switch {
	case strings.TrimSpace(providerError) != "":
		return oauthCallbackFailed
	case strings.TrimSpace(code) == "":
		return oauthCallbackIncomplete
	default:
		return oauthCallbackReceived
	}
}
