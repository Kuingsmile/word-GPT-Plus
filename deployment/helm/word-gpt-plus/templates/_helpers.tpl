{{/* Service names must start with a letter and cannot contain dots. Helm release names fit in 53 characters. */}}
{{- define "word-gpt-plus.fullname" -}}
{{- printf "word-gpt-%s" .Release.Name | replace "." "-" -}}
{{- end }}

{{- define "word-gpt-plus.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name | quote }}
{{- end }}

{{- define "word-gpt-plus.labels" -}}
{{ include "word-gpt-plus.selectorLabels" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version | replace "+" "_" }}
{{- end }}
