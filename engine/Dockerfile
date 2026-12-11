# Bohbo Docs editing engine.
#
# Builds Collabora Online from its MPL-2.0 source, using Collabora's own
# "from source" recipe (github.com/CollaboraOnline/online, docker/from-source-gh-action),
# then adds the Bohbo Docs branding from ./branding.
#
# Collabora Online is Copyright Collabora Productivity Ltd. and contributors,
# licensed under the Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/).
# "Collabora" and its logos are trademarks of Collabora Productivity; this image
# does not use them as its product name.

ARG UBUNTU=ubuntu:24.04

FROM ${UBUNTU} AS builder

# Which Collabora Online branch to build, and the matching prebuilt engine.
# "main" is Collabora's newest code. To pin a release branch, change both.
ARG COLLABORA_ONLINE_BRANCH=main
ARG ENGINE_ASSETS=https://github.com/CollaboraOnline/online/releases/download/for-code-assets/engine-main-assets.tar.gz
ARG COLLABORA_ONLINE_REPO=https://gerrit.collaboraoffice.com/online
# Commit of github.com/CollaboraOnline/online whose build recipe we follow.
ARG RECIPE_COMMIT=e300e8c9c1d1dcec1cf17c897cba7ba315bda079
ARG APP_NAME="Bohbo Docs"

ENV ENGINE_ASSETS=${ENGINE_ASSETS} \
    COLLABORA_ONLINE_REPO=${COLLABORA_ONLINE_REPO} \
    COLLABORA_ONLINE_BRANCH=${COLLABORA_ONLINE_BRANCH} \
    ONLINE_EXTRA_BUILD_OPTIONS="" \
    BOHBO_APP_NAME=${APP_NAME} \
    BUILDDIR=/build

RUN apt-get update && \
    DEBIAN_FRONTEND=noninteractive TZ=Etc/UTC apt-get -y install libpng16-16 fontconfig adduser cpio tzdata \
    findutils nano libcap2-bin openssl openssh-client \
    libxcb-shm0 libxcb-render0 libxrender1 libxext6 \
    fonts-wqy-zenhei fonts-wqy-microhei fonts-droid-fallback fonts-noto-cjk \
    python3-polib libcap-dev npm libpam-dev libzstd-dev wget git build-essential libtool \
    python3-lxml libpng-dev libcppunit-dev pkg-config rsync curl \
    zip ccache autoconf gperf nasm xsltproc flex bison uuid-dev ninja-build

RUN curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource_setup.sh && \
    bash /tmp/nodesource_setup.sh && apt-get install -y nodejs

WORKDIR /build

# Fetch Collabora's build recipe at a fixed commit.
RUN git init -q recipe && cd recipe && \
    git remote add origin https://github.com/CollaboraOnline/online && \
    git fetch -q --depth 1 origin "$RECIPE_COMMIT" && git checkout -q FETCH_HEAD && \
    cp docker/from-source-gh-action/build.sh docker/from-source-gh-action/start-collabora-online.sh /build/

# Give the product the Bohbo Docs name at build time.
RUN grep -q 'CPPFLAGS="\$engine_abi_flag" \$ONLINE_EXTRA_BUILD_OPTIONS' build.sh && \
    sed -i 's|CPPFLAGS="\$engine_abi_flag" \$ONLINE_EXTRA_BUILD_OPTIONS|CPPFLAGS="$engine_abi_flag" "--with-app-name=$BOHBO_APP_NAME" $ONLINE_EXTRA_BUILD_OPTIONS|' build.sh

RUN bash build.sh

# Add the Bohbo Docs look (logo, colors, title) to the web editor.
COPY branding /build/branding
COPY apply-branding.sh /build/apply-branding.sh
RUN bash /build/apply-branding.sh /build/branding /build/instdir/usr/share/coolwsd/browser/dist


FROM ${UBUNTU}

ENV LC_CTYPE=C.UTF-8

RUN apt-get update \
    && apt-get -y install libpng16-16 fontconfig adduser cpio tzdata findutils nano \
    libcap2-bin openssl openssh-client \
    libxcb-shm0 libxcb-render0 libxrender1 libxext6 \
    fonts-wqy-zenhei fonts-wqy-microhei fonts-droid-fallback fonts-noto-cjk \
    fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation2 \
    ca-certificates libnss-wrapper \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /build/instdir /
COPY --from=builder /build/start-collabora-online.sh /start-collabora-online.sh

# Same set-up as Collabora's own image (normally done by the package's post-install script).
RUN chmod +x /start-collabora-online.sh && \
    setcap cap_fowner,cap_chown,cap_sys_chroot=ep /usr/bin/coolforkit-caps && \
    setcap cap_sys_admin=ep /usr/bin/coolmount && \
    adduser --quiet --system --group --home /opt/cool cool && \
    rm -rf /opt/cool || true && \
    mkdir -p /opt/cool/child-roots /opt/cool/cache && \
    chown cool: /opt/cool /opt/cool/child-roots /opt/cool/cache && \
    fc-cache /opt/collaboraoffice/share/fonts/truetype && \
    coolwsd-systemplate-setup /opt/cool/systemplate /opt/collaboraoffice >/dev/null 2>&1 && \
    touch /var/log/coolwsd.log && chown cool:cool /var/log/coolwsd.log && \
    chown -R cool:cool /etc/coolwsd && \
    find /opt/cool -user cool -exec chown -h 1001:1001 {} \; && \
    usermod -u 1001 cool && groupmod -g 1001 cool && \
    chown cool:cool /etc/coolwsd/coolwsd.xml && chmod 640 /etc/coolwsd/coolwsd.xml && \
    chown cool:cool /etc/coolwsd && \
    rm -rf /etc/coolwsd/proof_key* && \
    chown cool:cool /start-collabora-online.sh

LABEL org.opencontainers.image.title="Bohbo Docs engine" \
      org.opencontainers.image.description="Collabora Online (MPL-2.0) built from source with Bohbo Docs branding" \
      org.opencontainers.image.licenses="MPL-2.0"

EXPOSE 9980
USER 1001
ENTRYPOINT ["/start-collabora-online.sh"]
