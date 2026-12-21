#!/bin/sh
# Certbot deploy hook: copies the renewed proxy certificate to where the proxy (running as
# an unprivileged user) can read it. The proxy picks up the new files within an hour.
# Install: sudo install -m 755 certbot-deploy-hook.sh /etc/letsencrypt/renewal-hooks/deploy/opentunnel-proxy.sh
DOMAIN=proxy.makeenerp.com
USER_NAME=frappe
DEST=/home/$USER_NAME/.config/opentunnel-proxy/tls

case " $RENEWED_DOMAINS " in *" $DOMAIN "*) ;; *) [ -n "$RENEWED_DOMAINS" ] && exit 0 ;; esac
SRC=/etc/letsencrypt/live/$DOMAIN
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$DEST"
install -m 600 -o "$USER_NAME" -g "$USER_NAME" "$SRC/privkey.pem" "$DEST/privkey.pem"
install -m 600 -o "$USER_NAME" -g "$USER_NAME" "$SRC/fullchain.pem" "$DEST/fullchain.pem"
