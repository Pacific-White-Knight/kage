# Kage's own GitHub Actions runner for the Android builds (see README.md next to this file).
# Ubuntu with the GitHub runner, Java 17 and the Android SDK the apps build with, so a build
# installs nothing. Node and the Java the job uses come from the job's setup-node / setup-java,
# kept in the runner's work volume between builds.
FROM ubuntu:24.04

ARG RUNNER_VERSION=2.338.2
ARG RUNNER_SHA256=baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40
# Android command-line tools (any recent build: it updates itself to cmdline-tools;latest below).
ARG CMDLINE_TOOLS_BUILD=13114758
# What kageamp/ and kage-mobile/ build with (react-native's gradle/libs.versions.toml, and the
# CMake scripts/build-apk.js pins). Change these when the apps move to newer ones.
ARG ANDROID_PACKAGES="platform-tools platforms;android-37.0 build-tools;37.0.0 ndk;27.1.12297006 cmake;3.31.6"

ENV DEBIAN_FRONTEND=noninteractive \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git git-lfs jq unzip zip xz-utils tini \
      build-essential python3 openjdk-17-jdk-headless \
 && rm -rf /var/lib/apt/lists/*

# The runner, as an unprivileged user (no sudo, no Docker socket).
RUN useradd -m -d /home/runner -s /bin/bash runner
WORKDIR /actions-runner
RUN curl -fsSL -o runner.tar.gz "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz" \
 && echo "${RUNNER_SHA256}  runner.tar.gz" | sha256sum -c - \
 && tar xzf runner.tar.gz && rm runner.tar.gz \
 && ./bin/installdependencies.sh \
 && rm -rf /var/lib/apt/lists/*

# The Android SDK, licenses accepted, owned by the runner so Gradle can add to it if it must.
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
 && curl -fsSL -o /tmp/tools.zip "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_BUILD}_latest.zip" \
 && unzip -q /tmp/tools.zip -d /tmp/tools && rm /tmp/tools.zip \
 && mv /tmp/tools/cmdline-tools "$ANDROID_HOME/cmdline-tools/bootstrap" \
 && yes | "$ANDROID_HOME/cmdline-tools/bootstrap/bin/sdkmanager" --licenses > /dev/null \
 && "$ANDROID_HOME/cmdline-tools/bootstrap/bin/sdkmanager" --install "cmdline-tools;latest" $ANDROID_PACKAGES > /dev/null \
 && rm -rf "$ANDROID_HOME/cmdline-tools/bootstrap" \
 && chown -R runner:runner "$ANDROID_HOME"

# Where the volumes go (created here so they start out owned by the runner).
RUN mkdir -p /work /runner-state /home/runner/.gradle /home/runner/.npm \
 && chown -R runner:runner /actions-runner /work /runner-state /home/runner

COPY entrypoint.sh /entrypoint.sh
# A Windows checkout may have given it CRLF line endings.
RUN sed -i 's/\r$//' /entrypoint.sh && chmod 755 /entrypoint.sh
# run.sh passes docker stop's signal on to the runner, which then closes its session with GitHub
# (without it, a restarted runner waits minutes for the old session to expire).
ENV RUNNER_MANUALLY_TRAP_SIG=1
USER runner
ENTRYPOINT ["/usr/bin/tini", "--", "/entrypoint.sh"]
