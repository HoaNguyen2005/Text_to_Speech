FROM quay.io/keycloak/keycloak:26.8.0 AS kc
FROM eclipse-temurin:21-jdk AS sync
COPY --from=kc /opt/keycloak/lib/lib/main /keycloak-lib
RUN --mount=type=bind,target=/build \
    set -eu; src=/build/profile-sync; \
    if [ -d /build/keycloak/profile-sync ]; then src=/build/keycloak/profile-sync; fi; \
    auth="$src/../email-pin/src"; \
    mkdir /classes; javac --release 21 -encoding UTF-8 -cp '/keycloak-lib/*' -d /classes "$src/ProfileSync.java" "$auth"/vn/text2speech/auth/*.java; \
    cp -R "$src/META-INF" /classes/; cp -R "$auth/resources/." /classes/; \
    jar --create --file /sync.jar -C /classes .
FROM kc
COPY --from=sync /sync.jar /opt/keycloak/providers/profile-sync.jar

ENV TTS_EMAIL_PIN_ENABLED=true KC_FEATURES=update-email KC_DB=postgres \
    KC_SPI_EMAIL_SENDER__PROVIDER=tts-apps-script \
    KC_HEALTH_ENABLED=true

# Render can build from the repository root. Local builds also accept ./keycloak.
RUN --mount=type=bind,target=/build \
    set -eu; \
    theme=/build/themes/text2speech; \
    if [ -d /build/keycloak/themes/text2speech ]; then \
      theme=/build/keycloak/themes/text2speech; \
    fi; \
    cp -R "$theme" /opt/keycloak/themes/; \
    /opt/keycloak/bin/kc.sh build

ENV KC_HTTP_ENABLED=true \
    KC_HTTP_PORT=10000 \
    KC_PROXY_HEADERS=xforwarded

EXPOSE 10000
CMD ["start", "--optimized"]
