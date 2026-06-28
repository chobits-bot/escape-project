#include <Arduino.h>

void setup() {
    Serial.begin(115200);
    delay(1000);
    Serial.println("\n=== GPIO SCAN TEST ===");
    Serial.println("Each pin will go HIGH for 2 seconds");
    Serial.println("Measure with multimeter to find which pin is which\n");
}

void loop() {
    int pins[] = {2, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27};
    int numPins = sizeof(pins) / sizeof(pins[0]);
    
    for (int i = 0; i < numPins; i++) {
        int pin = pins[i];
        pinMode(pin, OUTPUT);
        digitalWrite(pin, HIGH);
        Serial.printf("GPIO%d = HIGH (measure now!)\n", pin);
        delay(2000);
        digitalWrite(pin, LOW);
        pinMode(pin, INPUT);
        delay(500);
    }
    
    Serial.println("\n--- Scan complete, restarting... ---\n");
    delay(1000);
}
