package com.community.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.webkit.WebView
import java.lang.ref.WeakReference

/**
 * Keeps the existing WebView audio process foreground-prioritized while the
 * member listens in another app. The WebView owns playback and audio focus;
 * this service never fetches a media URL or starts/resumes a stream itself.
 */
internal class BackgroundAudioService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            pauseAudio()
            player = null
            stopSelf()
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(
            CHANNEL, getString(R.string.background_audio_channel), NotificationManager.IMPORTANCE_LOW,
        ))
        val stop = PendingIntent.getService(this, 0,
            Intent(this, BackgroundAudioService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val open = PendingIntent.getActivity(this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(R.string.background_audio_playing))
            .setContentIntent(open)
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_pause, getString(R.string.background_audio_stop), stop).build())
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else startForeground(ID, notification)
        promoted = true
        // A very short clip can end before Android delivers the start command.
        // Fulfil the foreground-service start contract before stopping it.
        if (player?.get() == null) stopSelf(startId)
        return START_NOT_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        pauseAudio()
        player = null
        stopSelf()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        promoted = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "square_audio"
        private const val ID = 127
        private const val ACTION_STOP = "com.community.app.STOP_BACKGROUND_AUDIO"
        private var player: WeakReference<WebView>? = null
        private var promoted = false

        fun update(context: Context, view: WebView, playing: Boolean) {
            if (!playing) {
                detach(context, view)
                return
            }
            player = WeakReference(view)
            try {
                context.startForegroundService(Intent(context, BackgroundAudioService::class.java))
            } catch (_: IllegalStateException) {
                // Android may reject starts after the app has already gone to
                // the background. Never interrupt or restart WebView audio.
                player = null
            } catch (_: SecurityException) {
                player = null
            }
        }

        fun detach(context: Context, view: WebView?) {
            if (view == null || player?.get() !== view) return
            player = null
            if (promoted) context.stopService(Intent(context, BackgroundAudioService::class.java))
        }

        private fun pauseAudio() {
            player?.get()?.evaluateJavascript("document.querySelectorAll('audio').forEach(a => a.pause())", null)
        }
    }
}
