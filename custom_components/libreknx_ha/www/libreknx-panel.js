class LibreKnxPanel extends HTMLElement {
  constructor() {
    super();
    this._hass = null;
    this._iframe = null;
    this._unsubTelegrams = null;
    this._messageHandler = this._handleMessage.bind(this);
  }

  connectedCallback() {
    window.addEventListener("message", this._messageHandler);
    if (!this._iframe) {
      this.style.display = "block";
      this.style.width = "100%";
      this.style.height = "100%";

      const iframe = document.createElement("iframe");
      iframe.setAttribute("src", "/libreknx_ha_static/app/index.html?mode=ha");
      iframe.setAttribute("title", "LibreKNX Engineering Workbench");
      iframe.style.border = "0";
      iframe.style.width = "100%";
      iframe.style.height = "100vh";
      iframe.style.display = "block";
      this._iframe = iframe;
      this.appendChild(iframe);
    }
  }

  disconnectedCallback() {
    window.removeEventListener("message", this._messageHandler);
    if (typeof this._unsubTelegrams === "function") {
      try {
        this._unsubTelegrams();
      } catch (_err) {
        // ignore unsubscribe error
      }
      this._unsubTelegrams = null;
    }
  }

  set hass(hass) {
    this._hass = hass;
    if (this._iframe && this._iframe.contentWindow) {
      this._postToApp({
        type: "libreknx-ha-ready",
        knxLoaded: Boolean(hass && hass.config && Array.isArray(hass.config.components) && hass.config.components.includes("knx")),
      });
    }
  }

  _postToApp(payload) {
    if (!this._iframe || !this._iframe.contentWindow) return;
    this._iframe.contentWindow.postMessage(payload, window.location.origin);
  }

  async _handleMessage(event) {
    if (event.origin !== window.location.origin) return;
    if (!this._iframe || event.source !== this._iframe.contentWindow) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "libreknx-ha-handshake") {
      this._postToApp({
        type: "libreknx-ha-ready",
        knxLoaded: Boolean(
          this._hass &&
            this._hass.config &&
            Array.isArray(this._hass.config.components) &&
            this._hass.config.components.includes("knx")
        ),
      });
      if (this._hass && this._hass.connection && !this._unsubTelegrams) {
        try {
          this._unsubTelegrams = await this._hass.connection.subscribeMessage(
            (ev) => {
              this._postToApp({ type: "libreknx-ha-telegram", telegram: ev });
            },
            { type: "libreknx_ha/subscribe_telegrams" }
          );
        } catch (_err) {
          // Fallback silently if knx not active yet
        }
      }
      return;
    }

    if (msg.type === "libreknx-ha-ws" && msg.requestId && msg.payload) {
      if (!this._hass || typeof this._hass.callWS !== "function") {
        this._postToApp({
          type: "libreknx-ha-ws-result",
          requestId: msg.requestId,
          error: "Home-Assistant-Verbindung noch nicht bereit.",
        });
        return;
      }
      try {
        const result = await this._hass.callWS(msg.payload);
        this._postToApp({
          type: "libreknx-ha-ws-result",
          requestId: msg.requestId,
          result,
        });
      } catch (err) {
        this._postToApp({
          type: "libreknx-ha-ws-result",
          requestId: msg.requestId,
          error: (err && err.message) || "Home-Assistant-WS-Fehler",
        });
      }
    }
  }
}

if (!customElements.get("libreknx-panel")) {
  customElements.define("libreknx-panel", LibreKnxPanel);
}
