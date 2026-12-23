# Word GPT Plus on Kubernetes

This chart runs the repository's static Nginx image. By default, one replica serves HTTP on port 80
behind a ClusterIP Service. Ingress and storage are off. The task pane connects to models directly
and keeps user data in the Word webview or browser, so the pods need no database or writable claim.

Use Helm 3 or 4 and a Kubernetes cluster with the `networking.k8s.io/v1` Ingress API (1.19+).
Run the commands from the repository root with `kubectl` pointed at your intended cluster.

## Try it locally with kind

With Docker and a default kind cluster on the computer running Word, load the local Compose image onto the nodes.

```sh
docker compose build
kind load docker-image word-gpt-plus-static:local
helm upgrade --install office ./deployment/helm/word-gpt-plus --kube-context kind-kind --wait
kubectl --context kind-kind port-forward service/word-gpt-office 3000:80
```

Keep the port forward running, open [the local site](http://localhost:3000/index.html) and install the
[loopback manifest](../../../release/self-hosted/manifest.xml) in Word. For the release named `office`,
the Deployment and Service are both named `word-gpt-office`.

## Deploy an HTTPS site

1. Build and push the image to a registry your cluster can reach. Replace the example repository and
   use a new tag for each build. The chart's default `word-gpt-plus-static:local` is a local build tag.

   ```sh
   docker build --target static -t registry.example.com/team/word-gpt-plus-static:build-42 .
   docker push registry.example.com/team/word-gpt-plus-static:build-42
   ```

2. Point your hostname at the Ingress controller. Provide a trusted TLS certificate in the release
   namespace. Save your overrides outside the checkout, for example in `../office-values.yaml`.
   Use your controller's class and the name of your TLS Secret. For private registries, also set
   `imagePullSecrets` to a list such as `[{ name: registry-credentials }]` referencing an existing Secret.

   ```yaml
   image:
     repository: registry.example.com/team/word-gpt-plus-static
     tag: build-42
   replicaCount: 2
   ingress:
     enabled: true
     className: traefik
     host: word.example.com
     tlsSecretName: word-tls
   env:
     - name: TZ
       value: UTC
   resources:
     requests: { cpu: 25m, memory: 32Mi }
     limits: { cpu: 500m, memory: 128Mi }
   ```

3. Install the chart and verify the site from a Word user's network. The Ingress sends the entire
   host, including `/assets/`, to the Service. The add-in requires the site root.

   ```sh
   helm upgrade --install office ./deployment/helm/word-gpt-plus --namespace word --create-namespace --values ../office-values.yaml --wait
   curl -fsSI https://word.example.com/index.html
   ```

4. Use the pinned Node.js and pnpm versions in [package.json](../../../package.json) from the same checkout
   to generate the Word manifest. Supply the exact public origin, including any non-default port.

   ```sh
   pnpm install --frozen-lockfile
   pnpm manifest static https://word.example.com
   ```

   [Install in Word](../../README.md#word-installation) using `release/generated/manifests/manifest-static.xml`.
   Repeat the Helm command with an updated image tag for upgrades. Keep the same origin to retain access
   to users' local workspaces. See [backups and upgrades](../../README.md#backups-and-upgrades).

## Configuration

See [values.yaml](values.yaml) for the defaults. Preview the resources with your overrides before installing.

```sh
helm template office ./deployment/helm/word-gpt-plus --values ../office-values.yaml
```

- `service.type` accepts `ClusterIP`, `NodePort` or `LoadBalancer`. Set `service.port` to change the Service
  and Ingress backend port. The container always listens on port 80. Set `service.nodePort` for a fixed
  node port with NodePort or LoadBalancer. Otherwise Kubernetes allocates it.
- `service.annotations` and `ingress.annotations` accept string values for your controller. When a gateway
  terminates TLS upstream, you can omit `ingress.tlsSecretName`. Remote Word clients still require HTTPS.
- `env` accepts Kubernetes environment variable entries, including `valueFrom`. Quote numeric or boolean
  strings. These variables affect the container only. Users configure models and API keys in Word.

## Optional team prompts

Follow the [access and file requirements](../../README.md#team-prompts) before enabling this feature.
Anyone with access to `/team-prompts.json` can read the pack. Protect the site and file with your gateway.
Provide **one** source in the release namespace and rerun the Helm upgrade with the updated values.

- For a ConfigMap, run `kubectl -n word create configmap office-prompts --from-file=team-prompts.json=/path/to/team-prompts.json`
  and add the following to your values file.

  ```yaml
  teamPrompts:
    existingConfigMap: office-prompts
  ```

- For an existing persistent volume claim, place `team-prompts.json` at the volume root and set
  `teamPrompts.existingClaim` to the claim name. Choose an access mode that supports your replica placement.

Only the file is mounted, read-only, at `/opt/word-gpt/taskpane/team-prompts.json`. The chart leaves both
resources under your control. If you change the pack without changing the source name, run
`kubectl -n word rollout restart deployment/word-gpt-office` to refresh the
[subPath mount](https://kubernetes.io/docs/concepts/configuration/configmap/#mounted-configmaps-are-updated-automatically).
