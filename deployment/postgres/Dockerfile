FROM postgres:16-alpine
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3 zlib \
        krb5-libs libuuid libxml2 libxslt musl musl-utils && \
    rm -f /usr/local/bin/gosu && \
    install -d -o postgres -g postgres -m 0700 /var/lib/postgresql/data
USER postgres
