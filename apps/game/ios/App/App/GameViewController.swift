import Capacitor
import WebKit

final class GameViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        if #available(iOS 14.5, *) {
            // The game handles touches on the map. WebKit's text loupe can
            // otherwise appear during a held touch or deployment drag.
            configuration.preferences.isTextInteractionEnabled = false
        }
        return configuration
    }
}
