from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd


CSV_FILE = Path(__file__).with_name("webrtc_pc1_pc2_stats.csv")
OUTPUT_IMAGE = Path(__file__).with_name("bitrate_over_time.png")


def main():
    # Load the CSV that was downloaded from the WebRTC test page.
    dataframe = pd.read_csv(CSV_FILE)

    # Convert bitrate values to numbers and ignore empty rows.
    bitrate_series = pd.to_numeric(
        dataframe["senderBitrateKbps"],
        errors="coerce"
    ).dropna()

    if bitrate_series.empty:
        print("No valid senderBitrateKbps samples were found in the CSV file.")
        return

    sample_numbers = range(1, len(bitrate_series) + 1)

    # Plot bitrate by sample number and save the figure as a PNG.
    plt.figure(figsize=(10, 5))
    plt.plot(sample_numbers, bitrate_series, marker="o")
    plt.title("WebRTC Sender Bitrate Over Time")
    plt.xlabel("Sample Number")
    plt.ylabel("Bitrate (kbps)")
    plt.grid(True)
    plt.tight_layout()
    plt.savefig(OUTPUT_IMAGE)

    # Print a short summary of the bitrate values.
    print(f"Number of samples: {len(bitrate_series)}")
    print(f"Average bitrate: {bitrate_series.mean():.2f} kbps")
    print(f"Minimum bitrate: {bitrate_series.min():.2f} kbps")
    print(f"Maximum bitrate: {bitrate_series.max():.2f} kbps")
    print(f"Bitrate standard deviation: {bitrate_series.std():.2f} kbps")


if __name__ == "__main__":
    main()
