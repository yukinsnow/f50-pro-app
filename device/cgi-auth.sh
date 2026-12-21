#!/system/bin/sh
# Shared CGI authorization check. Caller must set $D to the app directory (contains reef/auth).
# The cookie token lives in the private file $D/reef/auth and is never stored in CGI sources.
cgi_auth_check() {
  _tok=$(printf '%s' "${HTTP_COOKIE:-}" | sed -n 's/.*f50auth=\([a-f0-9]*\).*/\1/p')
  _exp=$(tr -d '\r\n' < "$D/reef/auth" 2>/dev/null)
  [ -n "$_exp" ] && [ "$_tok" = "$_exp" ]
}
