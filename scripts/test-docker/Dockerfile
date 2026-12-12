# The image that scripts/test-docker.sh runs the tests in. Its fonts give the
# same text metrics on every host. Pinned by digest, as a tag can be pushed
# again with other contents; its browsers are built for one version of
# playwright, which scripts/test-docker.sh checks.
FROM mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe

# pnpm, installed from package-lock.json.
WORKDIR /opt/pnpm
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
  && ln -s /opt/pnpm/node_modules/.bin/pnpm /usr/local/bin/pnpm
