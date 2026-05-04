from pathlib import Path

import pandas as pd


RESULTS_DIR = Path(__file__).parent / "results" / "final"
CSV_PATTERN = "frame_aware_control_run*.csv"
UNSTABLE_STATE = "BURSTY / UNSTABLE"
FRAME_CHANGE_BURST_STATE = "FRAME CHANGE BURST"


def summarize_run(csv_file):
    # Load one frame-aware control run and keep rows with valid bitrate values.
    dataframe = pd.read_csv(csv_file)

    bitrate_columns = [
        "senderBitrateKbps",
        "smoothedBitrateKbps",
        "controlledBitrateKbps"
    ]

    for column in bitrate_columns:
        dataframe[column] = pd.to_numeric(dataframe[column], errors="coerce")

    valid_samples = dataframe.dropna(subset=bitrate_columns).copy()

    if valid_samples.empty:
        return None

    total_samples = len(valid_samples)
    frame_change_bursts = (
        valid_samples["frameChangeState"] == FRAME_CHANGE_BURST_STATE
    ).sum()
    baseline_unstable = (valid_samples["stabilityState"] == UNSTABLE_STATE).sum()
    smoothed_unstable = (
        valid_samples["smoothedStabilityState"] == UNSTABLE_STATE
    ).sum()
    control_applied = (
        valid_samples["controlReason"].fillna("NONE").astype(str) != "NONE"
    ).sum()

    return {
        "run": csv_file.name,
        "total_samples": total_samples,
        "frame_change_bursts": frame_change_bursts,
        "baseline_unstable_percent": (baseline_unstable / total_samples) * 100,
        "smoothed_unstable_percent": (smoothed_unstable / total_samples) * 100,
        "control_applied_count": control_applied,
        "average_baseline_bitrate": valid_samples["senderBitrateKbps"].mean(),
        "average_smoothed_bitrate": valid_samples["smoothedBitrateKbps"].mean(),
        "average_controlled_bitrate": valid_samples["controlledBitrateKbps"].mean()
    }


def print_run_summary(summary):
    print(summary["run"])
    print(f"  Total samples: {summary['total_samples']}")
    print(f"  Frame change bursts: {summary['frame_change_bursts']}")
    print(f"  Baseline unstable %: {summary['baseline_unstable_percent']:.2f}%")
    print(f"  Smoothed unstable %: {summary['smoothed_unstable_percent']:.2f}%")
    print(f"  Control applied count: {summary['control_applied_count']}")
    print(f"  Average baseline bitrate: {summary['average_baseline_bitrate']:.2f} kbps")
    print(f"  Average smoothed bitrate: {summary['average_smoothed_bitrate']:.2f} kbps")
    print(f"  Average controlled bitrate: {summary['average_controlled_bitrate']:.2f} kbps")


def main():
    csv_files = sorted(RESULTS_DIR.glob(CSV_PATTERN))

    if not csv_files:
        print(f"No CSV files matched {RESULTS_DIR / CSV_PATTERN}")
        return

    summaries = []

    for csv_file in csv_files:
        summary = summarize_run(csv_file)

        if summary is None:
            print(f"{csv_file.name}: no valid bitrate samples found.")
            continue

        summaries.append(summary)
        print_run_summary(summary)
        print()

    if not summaries:
        print("No valid frame-aware control runs were found.")
        return

    summary_table = pd.DataFrame(summaries)

    print("Overall average across runs")
    print(f"  Total samples: {summary_table['total_samples'].mean():.2f}")
    print(f"  Frame change bursts: {summary_table['frame_change_bursts'].mean():.2f}")
    print(
        "  Baseline unstable %: "
        f"{summary_table['baseline_unstable_percent'].mean():.2f}%"
    )
    print(
        "  Smoothed unstable %: "
        f"{summary_table['smoothed_unstable_percent'].mean():.2f}%"
    )
    print(
        "  Control applied count: "
        f"{summary_table['control_applied_count'].mean():.2f}"
    )
    print(
        "  Average baseline bitrate: "
        f"{summary_table['average_baseline_bitrate'].mean():.2f} kbps"
    )
    print(
        "  Average smoothed bitrate: "
        f"{summary_table['average_smoothed_bitrate'].mean():.2f} kbps"
    )
    print(
        "  Average controlled bitrate: "
        f"{summary_table['average_controlled_bitrate'].mean():.2f} kbps"
    )


if __name__ == "__main__":
    main()
