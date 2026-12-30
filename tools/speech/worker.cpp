// One isolated whisper.cpp context per job. PCM and text only travel over
// anonymous pipes. The Rust parent owns decoding, timestamps and cancellation.
#include "whisper.h"
#include "json.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using nlohmann::json;

static bool send_frame(const std::string & data) {
    if (data.empty() || data.size() > 4 * 1024 * 1024) return false;
    const auto length = uint32_t(data.size());
    return std::fwrite(&length, sizeof(length), 1, stdout) == 1 &&
           std::fwrite(data.data(), 1, length, stdout) == length && std::fflush(stdout) == 0;
}

// Keep the driver completely out of the CPU retry, even during enumeration.
// Whisper numbers both discrete and integrated devices in registry order.
static std::string select_device(whisper_context_params & params, uintmax_t model_bytes, bool gpu) {
    params.use_gpu = false;
    std::string label = "CPU";
    if (!gpu) return label;
#ifdef _WIN32
    if (!ggml_backend_load("./vulkan/ggml-vulkan.dll")) return label;
    const char * backend = "Vulkan · ";
#else
    // The Mac build links Metal statically, including its shaders.
    const char * backend = "Metal · ";
#endif
    size_t best = 0;
    int index = 0;
    for (size_t i = 0; i < ggml_backend_dev_count(); ++i) {
        const auto device = ggml_backend_dev_get(i);
        const auto type = ggml_backend_dev_type(device);
        if (type != GGML_BACKEND_DEVICE_TYPE_GPU && type != GGML_BACKEND_DEVICE_TYPE_IGPU) continue;
        size_t available = 0, capacity = 0;
        ggml_backend_dev_memory(device, &available, &capacity);
        // Leave room for the KV cache, compute graph, driver and video preview.
#ifdef _WIN32
        if (type != GGML_BACKEND_DEVICE_TYPE_GPU) {
            ++index;
            continue;
        }
#endif
        if (available >= model_bytes + (1ull << 30) && available > best) {
            best = available;
            params.use_gpu = true;
            params.gpu_device = index;
            label = std::string(backend) + ggml_backend_dev_description(device);
        }
        ++index;
    }
    return label;
}

static json offsets(int64_t from, int64_t to) {
    return {{"from", from * 10}, {"to", to * 10}};  // centiseconds to milliseconds
}

static json transcript(whisper_context * ctx, const std::string & language) {
    const std::string found = language == "auto" ? whisper_lang_str(whisper_full_lang_id(ctx)) : language;
    json segments = json::array();
    for (int s = 0; s < whisper_full_n_segments(ctx); ++s) {
        json tokens = json::array();
        double log_sum = 0;
        int count = 0;
        std::string word;
        int64_t start = 0;
        for (int t = 0; t < whisper_full_n_tokens(ctx, s); ++t) {
            const auto token = whisper_full_get_token_data(ctx, s, t);
            if (token.id >= whisper_token_eot(ctx)) continue;
            log_sum += std::log(std::clamp(token.p, 1e-9f, 1.0f));
            ++count;
            // Byte-pair tokens can split a Japanese or Chinese character.
            // Join through the last continuation byte before emitting UTF-8.
            if (word.empty()) start = token.t0;
            word += whisper_full_get_token_text(ctx, s, t);
            if (t + 1 < whisper_full_n_tokens(ctx, s)) {
                const auto next = whisper_full_get_token_text(ctx, s, t + 1);
                if ((static_cast<unsigned char>(next[0]) & 0xc0) == 0x80) continue;
            }
            tokens.push_back({{"text", word}, {"offsets", offsets(start, token.t1)}});
            word.clear();
        }
        segments.push_back({
            {"offsets", offsets(whisper_full_get_segment_t0(ctx, s), whisper_full_get_segment_t1(ctx, s))},
            {"text", whisper_full_get_segment_text(ctx, s)},
            {"noSpeech", whisper_full_get_segment_no_speech_prob(ctx, s)},
            {"meanLogProb", count ? log_sum / count : -20.0},
            {"tokens", std::move(tokens)},
        });
    }
    return {{"result", {{"language", found}}}, {"transcription", std::move(segments)}};
}

static int run(const std::filesystem::path & model, int threads, bool gpu) {
#ifdef _WIN32
    ggml_backend_load_all_from_path(".");
#else
    if (!gpu) setenv("GGML_METAL_DEVICES", "0", 1);
#endif
    if (!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_CPU)) return 2;
    auto params = whisper_context_default_params();
    const auto device = select_device(params, std::filesystem::file_size(model), gpu);
    std::unique_ptr<whisper_context, decltype(&whisper_free)> ctx(
        whisper_init_from_file_with_params(model.u8string().c_str(), params), whisper_free);
    if (!ctx || !send_frame("EZAS2 " + device)) return 3;

    auto options = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    options.print_progress = options.print_realtime = options.print_timestamps = false;
    options.n_threads = std::clamp(threads, 1, 12);
    options.no_context = true;
    options.token_timestamps = true;
    options.suppress_nst = true;
    options.beam_search.beam_size = 5;
    options.greedy.best_of = 5;
    uint32_t size = 0;
    while (std::fread(&size, sizeof(size), 1, stdin) == 1) {
        if (size == 0 || size > 16) return 4;
        std::string language(size, '\0');
        if (std::fread(language.data(), 1, size, stdin) != size ||
            (language != "auto" && whisper_lang_id(language.c_str()) < 0)) return 4;
        if (std::fread(&size, sizeof(size), 1, stdin) != 1 || size > 1024) return 4;
        std::string prompt(size, '\0');
        if (size && std::fread(prompt.data(), 1, size, stdin) != size) return 4;
        if (std::fread(&size, sizeof(size), 1, stdin) != 1 ||
            !size || size > 30 * WHISPER_SAMPLE_RATE * 2 || size % 2) return 5;
        std::vector<int16_t> data(size / 2);
        if (std::fread(data.data(), 1, size, stdin) != size) return 5;
        std::vector<float> pcm(data.size());
        std::transform(data.begin(), data.end(), pcm.begin(), [](int16_t n) { return n / 32768.0f; });
        options.language = language.c_str();
        options.initial_prompt = prompt.empty() ? nullptr : prompt.c_str();
        if (whisper_full(ctx.get(), options, pcm.data(), int(pcm.size()))) return 6;
        const auto result = transcript(ctx.get(), language);
        if (!send_frame(result.dump(-1, ' ', false, json::error_handler_t::replace))) return 7;
    }
    return std::feof(stdin) ? 0 : 8;
}

#ifdef _WIN32
int wmain(int argc, wchar_t ** argv) {
    const auto automatic = L"auto";
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#else
int main(int argc, char ** argv) {
    const auto automatic = "auto";
#endif
    if (argc != 4) return 1;
    try {
        return run(argv[1], std::stoi(argv[2]), std::basic_string_view(argv[3]) == automatic);
    } catch (...) {
        return 9;
    }
}
