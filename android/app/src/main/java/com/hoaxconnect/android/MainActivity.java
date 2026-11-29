package com.hoaxconnect.android;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Android development shell. No tunnel is established by this activity.
 * Do not present this build as a working VPN or publish it to users.
 */
public final class MainActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setGravity(Gravity.CENTER);
        layout.setPadding(32, 32, 32, 32);
        TextView title = new TextView(this);
        title.setText("HoaxConnect Android");
        title.setTextSize(24);
        TextView status = new TextView(this);
        status.setText("Development shell · VPN connection is not available yet.");
        layout.addView(title);
        layout.addView(status);
        setContentView(layout);
    }
}
