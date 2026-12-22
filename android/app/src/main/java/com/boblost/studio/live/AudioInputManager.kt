package com.boblost.studio.live

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject

/** Process-wide input inventory and selection shared by the Activity and foreground capture service. */
internal class AudioInputManager private constructor(context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val prefs = context.getSharedPreferences("studio_audio_routing", Context.MODE_PRIVATE)
    private val main = Handler(Looper.getMainLooper())
    private val listeners = mutableSetOf<(JSONObject) -> Unit>()
    @Volatile var voice: NativeVoiceSettings = NativeVoiceSettings(
        prefs.getInt("voiceGain", 100), prefs.getBoolean("voiceLowCut", false),
        prefs.getBoolean("voiceCompressor", false), prefs.getBoolean("voiceLimiter", false),
        prefs.getBoolean("voiceEchoCancellation", false), prefs.getBoolean("voiceNoiseSuppression", false),
    )
        private set
    private val supportsEcho by lazy { runCatching { AcousticEchoCanceler.isAvailable() }.getOrDefault(false) }
    private val supportsNoise by lazy { runCatching { NoiseSuppressor.isAvailable() }.getOrDefault(false) }
    private var activeEcho = false
    private var activeNoise = false
    private var peak = 0
    private val meterListeners = mutableSetOf<(Int) -> Unit>()
    private var captureOwner: Any? = null
    private var captureResult = "idle"
    private var routed: Input? = null
    private var inventory = emptyList<Input>()
    private var candidates = emptyList<AudioInputPolicy.Candidate>()
    private var requested: Input? = null
    private var confirmedInternal: Input? = null // Memory only; never restored from prefs.
    private var preferExternal = prefs.getBoolean("preferExternal", true)

    data class Input(
        val info: AudioDeviceInfo,
        val id: Int,
        val type: Int,
        val productName: String,
        val address: String,
        val label: String,
        val connection: String,
        val priority: Int,
    ) {
        // An address may contain a Bluetooth identifier; keep it out of the WebView and relay.
        fun json(): JSONObject = JSONObject().put("id", id).put("type", type)
            .put("productName", productName).put("displayLabel", label).put("connection", connection)
    }

    private val callback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
            Log.d(TAG, "onAudioDevicesAdded ids=${addedDevices.map { it.id }}")
            refresh()
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
            Log.d(TAG, "onAudioDevicesRemoved ids=${removedDevices.map { it.id }}")
            refresh()
        }
    }

    init {
        refresh()
        audio.registerAudioDeviceCallback(callback, main)
    }

    @Synchronized
    private fun refresh() {
        inventory = audio.getDevices(AudioManager.GET_DEVICES_INPUTS).mapNotNull(::input)
            .sortedWith(compareBy<Input> { it.priority }.thenBy { it.label }.thenBy { it.id })
        candidates = inventory.map { AudioInputPolicy.Candidate(it.id, it.priority) }
        for (i in inventory) {
            if (Log.isLoggable(TAG, Log.DEBUG)) Log.d(TAG,
                "GET_DEVICES_INPUTS id=${i.id} type=${i.type} productName=${i.productName} address=${i.address} displayLabel=${i.label}")
        }
        // Device IDs belong to the current attachment, not the accessory or the user.
        requested = requested?.let { old -> inventory.find { it.id == old.id && it.type == old.type &&
            it.address == old.address } }
        confirmedInternal = confirmedInternal?.let { old -> inventory.find { it.id == old.id &&
            it.type == old.type && it.address == old.address } }
        if (routed?.id?.let { id -> inventory.none { it.id == id } } == true) {
            routed = null
            captureResult = "waiting"
        }
        publish()
    }

    @Synchronized
    fun select(id: Int): JSONObject? {
        val item = inventory.find { it.id == id && AudioInputPolicy.isExternal(it.priority) } ?: return null
        confirmedInternal = null
        requested = item
        if (item.priority > 1) preferExternal = false
        prefs.edit {
            putBoolean("preferExternal", preferExternal)
        }
        publish()
        return snapshot()
    }

    @Synchronized
    fun internalChoice(id: Int): Input? =
        inventory.find { it.id == id && it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }

    /** Called only after the positive action of the in-app Android confirmation dialog. */
    @Synchronized
    fun confirmInternal(choice: Input): JSONObject? {
        val item = internalChoice(choice.id)?.takeIf { it.address == choice.address } ?: return null
        confirmedInternal = item
        publish()
        return snapshot()
    }

    @Synchronized
    fun clearInternalSelection() {
        if (confirmedInternal == null) return
        confirmedInternal = null
        publish()
    }

    @Synchronized
    fun prefer(value: Boolean): JSONObject {
        if (value) confirmedInternal = null
        preferExternal = value
        prefs.edit {
            putBoolean("preferExternal", value)
        }
        publish()
        return snapshot()
    }

    @Synchronized
    fun selected(wiredLegacy: Boolean): Input? {
        val chosen = AudioInputPolicy.choose(candidates, requested?.id, preferExternal, wiredLegacy, confirmedInternal?.id)
        return inventory.firstOrNull { it.id == chosen }
    }

    @Synchronized
    fun snapshot(): JSONObject {
        val effective = selected(false)
        // Keep internal choices separate so older WebViews cannot offer them without the new flow.
        val choices = inventory.filter { AudioInputPolicy.isExternal(it.priority) }
        return JSONObject().put("devices", JSONArray(choices.map { it.json() }))
            .put("selectedId", effective?.id ?: JSONObject.NULL)
            .put("suggestedId", choices.firstOrNull()?.id ?: JSONObject.NULL)
            .put("internalDevices", JSONArray(inventory.filter { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }.map { it.json() }))
            .put("internalSelected", effective?.priority == AudioInputPolicy.INTERNAL)
            .put("externalOnly", effective?.priority != AudioInputPolicy.INTERNAL)
            .put("preferExternal", preferExternal && effective?.priority != AudioInputPolicy.INTERNAL)
            .put("voice", voiceJson())
            .put("routeState", captureResult)
            .put("routedDevice", routed?.json() ?: JSONObject.NULL)
    }

    @Synchronized
    fun setVoice(settings: NativeVoiceSettings): JSONObject {
        voice = settings
        prefs.edit {
            putInt("voiceGain", settings.gainPercent)
            putBoolean("voiceLowCut", settings.lowCut)
            putBoolean("voiceCompressor", settings.compressor)
            putBoolean("voiceLimiter", settings.limiter)
            putBoolean("voiceEchoCancellation", settings.echoCancellation)
            putBoolean("voiceNoiseSuppression", settings.noiseSuppression)
        }
        publish()
        return snapshot()
    }

    private fun voiceJson(): JSONObject = JSONObject()
        .put("gainPercent", voice.gainPercent)
        .put("lowCut", voice.lowCut).put("compressor", voice.compressor).put("limiter", voice.limiter)
        .put("echoCancellation", voice.echoCancellation).put("noiseSuppression", voice.noiseSuppression)
        .put("supportsEcho", supportsEcho).put("supportsNoise", supportsNoise)
        .put("activeEcho", activeEcho).put("activeNoise", activeNoise).put("level", peak)

    @Synchronized
    fun effects(owner: Any, echo: Boolean, noise: Boolean) {
        if (captureOwner !== owner || (activeEcho == echo && activeNoise == noise)) return
        activeEcho = echo
        activeNoise = noise
        publish()
    }

    @Synchronized
    fun meter(owner: Any, value: Int) {
        if (captureOwner !== owner || peak == value) return
        peak = value
        main.post { meterListeners.toList().forEach { it(value) } }
    }

    fun observeMeter(listener: (Int) -> Unit) { main.post { meterListeners.add(listener) } }
    fun unobserveMeter(listener: (Int) -> Unit) { main.post { meterListeners.remove(listener) } }

    @Synchronized
    fun capture(owner: Any, state: String, device: AudioDeviceInfo? = null) {
        if (state == "starting") captureOwner = owner
        if (captureOwner !== owner) return
        val next = device?.let(::input)
        if (captureResult == state && routed?.id == next?.id) return
        captureResult = state
        routed = next
        if (state != "routed") meter(owner, 0)
        if (state == "idle") {
            activeEcho = false
            activeNoise = false
            captureOwner = null
        }
        publish()
    }

    fun observe(listener: (JSONObject) -> Unit) { main.post { listeners.add(listener); listener(snapshot()) } }
    fun unobserve(listener: (JSONObject) -> Unit) { main.post { listeners.remove(listener) } }
    private fun publish() { main.post { val state = snapshot(); listeners.toList().forEach { it(state) } } }

    fun supportsRaw(): Boolean = audio.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED) == "true"

    /** Legacy SCO is the only route permitted to change the communication selection. */
    @Suppress("DEPRECATION")
    fun openSco(input: Input): AutoCloseable? {
        if (input.type != AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return null
        if (Build.VERSION.SDK_INT >= 31) {
            val candidates = audio.availableCommunicationDevices.filter { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
            val endpoint = candidates.firstOrNull { input.address.isNotBlank() && it.address == input.address }
                ?: candidates.singleOrNull()?.takeIf { input.address.isBlank() || it.address.isBlank() }
                ?: error("O Android não encontrou uma rota Bluetooth SCO para a entrada escolhida.")
            val previous = audio.communicationDevice
            if (previous?.id == endpoint.id) return null
            check(audio.setCommunicationDevice(endpoint)) { "O Android não ativou a entrada Bluetooth SCO." }
            return AutoCloseable {
                if (audio.communicationDevice?.id == endpoint.id) {
                    if (previous == null || !audio.setCommunicationDevice(previous)) audio.clearCommunicationDevice()
                }
            }
        }
        audio.startBluetoothSco()
        return AutoCloseable { audio.stopBluetoothSco() }
    }

    private fun input(device: AudioDeviceInfo): Input? {
        if (!device.isSource) return null
        val type = device.type
        val name = device.productName.toString().trim().replace(Regex("[\\p{Cc}\\p{Cf}]"), "").take(120)
        val usable = name.isNotEmpty() && !genericName.matches(name) && !name.equals(Build.MODEL, ignoreCase = true)
        val v8 = usable && Regex("(?i)(?:^|[^a-z0-9])v8(?:[^a-z0-9]|$)").containsMatchIn(name)
        val (connection, priority, label) = when (type) {
            AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET ->
                Triple("USB", 0, if (v8) "Mesa V8 (USB)" else if (usable) "$name (USB)" else "Interface USB (Mesa V8)")
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_LINE_ANALOG ->
                Triple("P2", 1, if (v8) "Mesa V8 (P2)" else if (usable) "$name (P2)" else "Mesa V8 / Headset (P2)")
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLUETOOTH_SCO ->
                Triple("Bluetooth", 2, if (usable) "$name (Bluetooth)" else "Headset (Bluetooth)")
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> Triple("Interno", AudioInputPolicy.INTERNAL, "Microfone interno")
            else -> return null // Excludes outputs, playback loopback, tuner/telephony and virtual endpoints.
        }
        val address = if (Build.VERSION.SDK_INT >= 28) device.address else ""
        return Input(device, device.id, type, name, address, label, connection, priority)
    }

    companion object {
        const val TAG = "BobLostAudio"
        private val genericName = Regex("(?i)^(android|default|unknown|speakerphone|speaker|headset earpiece|microphone|headset|usb(?: audio)?(?: device)?|bluetooth|built.?in mic)$")
        @Volatile private var instance: AudioInputManager? = null
        fun get(context: Context): AudioInputManager = instance ?: synchronized(this) {
            instance ?: AudioInputManager(context.applicationContext).also { instance = it }
        }
    }
}
