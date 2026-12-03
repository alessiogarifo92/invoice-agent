{{- define "invoice-agent.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "invoice-agent.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/* Selector labels for one component: api, worker, frontend, postgres, setup. */}}
{{- define "invoice-agent.selector" -}}
app.kubernetes.io/name: {{ .root.Chart.Name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "invoice-agent.apiImage" -}}
{{ .Values.image.api.repository }}:{{ .Values.image.api.tag | default .Chart.AppVersion }}
{{- end -}}

{{- define "invoice-agent.frontendImage" -}}
{{ .Values.image.frontend.repository }}:{{ .Values.image.frontend.tag | default .Chart.AppVersion }}
{{- end -}}

{{/* Environment shared by the api and the workers: plain config, then Secret references. */}}
{{- define "invoice-agent.appEnv" -}}
{{- range $name, $value := .Values.config }}
- name: {{ $name }}
  value: {{ $value | quote }}
{{- end }}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ required "secrets.database is required" .Values.secrets.database }}
      key: DATABASE_URL
{{- end -}}

{{- define "invoice-agent.appEnvFrom" -}}
{{- if .Values.secrets.app }}
envFrom:
  - secretRef:
      name: {{ .Values.secrets.app }}
      optional: true
{{- end }}
{{- end -}}

{{/* The images write only to /tmp (K1), so the root filesystem can stay read-only. */}}
{{- define "invoice-agent.tmpVolume" -}}
- name: tmp
  emptyDir: {}
{{- end -}}

{{- define "invoice-agent.tmpMount" -}}
- name: tmp
  mountPath: /tmp
{{- end -}}

{{/* Owner connection and optional app-role password for the setup Job's containers. */}}
{{- define "invoice-agent.setupEnv" -}}
env:
  - name: OWNER_DATABASE_URL
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.database }}
        key: OWNER_DATABASE_URL
  - name: APP_ROLE_PASSWORD
    valueFrom:
      secretKeyRef:
        name: {{ .Values.secrets.database }}
        key: APP_ROLE_PASSWORD
        optional: true
resources:
  {{- toYaml .Values.setup.resources | nindent 2 }}
securityContext:
  {{- toYaml .Values.containerSecurityContext | nindent 2 }}
{{- end -}}

{{/* Pod-level hardening (K3): no service-account token, non-root, seccomp RuntimeDefault. */}}
{{- define "invoice-agent.podSecurity" -}}
automountServiceAccountToken: false
securityContext:
  {{- toYaml .Values.podSecurityContext | nindent 2 }}
{{- end -}}

{{/* Prefer spreading replicas over nodes, so one node going away leaves the others running. */}}
{{- define "invoice-agent.spread" -}}
affinity:
  podAntiAffinity:
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 100
        podAffinityTerm:
          topologyKey: kubernetes.io/hostname
          labelSelector:
            matchLabels:
              {{- include "invoice-agent.selector" . | nindent 14 }}
{{- end -}}
