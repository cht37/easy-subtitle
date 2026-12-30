// One process per translation job. No HTTP service, shell, prompt files or logs.
// The parent owns stdin/stdout. Each frame is a little-endian u32 + UTF-8 bytes.
#include "llama.h"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using Tokens = std::vector<llama_token>;
static constexpr uint32_t context_size = 2048;
static constexpr uint32_t max_input_bytes = 1024;

static Tokens tokenize(const llama_vocab * vocab, const std::string & text, bool controls) {
    Tokens out(text.size() + 8);
    int n = llama_tokenize(vocab, text.data(), int(text.size()), out.data(), int(out.size()), false, controls);
    if (n <= 0) throw std::runtime_error("tokenize");
    out.resize(n);
    return out;
}

static void decode(llama_context * ctx, llama_batch_ext * batch, llama_pos pos, const Tokens & tokens) {
    llama_batch_ext_clear(batch);
    int idx = -1;
    for (const auto token : tokens) {
        idx = llama_batch_ext_add_token(batch, 0, token);
        if (idx < 0 || !llama_batch_ext_set_pos(batch, idx, &pos)) throw std::runtime_error("batch");
        ++pos;
    }
    if (!llama_batch_ext_set_output_logits(batch, idx, true) ||
        llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch) != 0) throw std::runtime_error("decode");
}

static std::string translate(llama_context * ctx, llama_batch_ext * batch, const llama_vocab * vocab,
                             const Tokens & prefix, const Tokens & suffix, const std::string & text) {
    // Retain only the invariant instruction. A subtitle cannot act as a special
    // token, inject a chat role, or carry its KV state into another subtitle.
    auto memory = llama_get_memory(ctx);
    Tokens prompt;
    llama_pos pos = int(prefix.size());
    if (!llama_memory_seq_rm(memory, 0, int(prefix.size()), -1)) {
        llama_memory_clear(memory, false);
        pos = 0;
        prompt = prefix;
    }
    auto source = tokenize(vocab, text, false);
    prompt.insert(prompt.end(), source.begin(), source.end());
    prompt.insert(prompt.end(), suffix.begin(), suffix.end());
    decode(ctx, batch, pos, prompt);
    pos += int(prompt.size());

    auto chain = llama_sampler_chain_init(llama_sampler_chain_default_params());
    std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(chain, llama_sampler_free);
    llama_sampler_chain_add(chain, llama_sampler_init_penalties(llama_vocab_n_tokens(vocab), 64, 1.05f, 0, 0));
    llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    const size_t limit = std::clamp<size_t>(source.size() * 4 + 32, 64, 640);
    Tokens result;
    for (size_t n = 0; n < limit; ++n) {
        llama_token token = llama_sampler_sample(chain, ctx, -1);
        if (llama_vocab_is_eog(vocab, token)) {
            if (result.empty()) return {};
            std::string out(65536, '\0');
            int count = llama_detokenize(vocab, result.data(), int(result.size()),
                                         out.data(), int(out.size()), true, false);
            if (count <= 0) return {};
            out.resize(count);
            return out;
        }
        result.push_back(token);
        decode(ctx, batch, pos++, {token});
    }
    return {}; // Signal an incomplete output. Never publish a truncated translation.
}

static int run(const std::string & path, bool to_japanese, int threads) {
    auto params = llama_model_default_params();
    params.n_gpu_layers = 0;
    std::unique_ptr<llama_model, decltype(&llama_model_free)> model(
        llama_model_load_from_file(path.c_str(), params), llama_model_free);
    if (!model) return 2;
    auto options = llama_context_default_params();
    options.n_ctx = context_size;
    options.n_batch = context_size;
    options.n_threads = options.n_threads_batch = std::clamp(threads, 1, 12);
    std::unique_ptr<llama_context, decltype(&llama_free)> ctx(
        llama_init_from_model(model.get(), options), llama_free);
    if (!ctx) return 3;
    std::unique_ptr<llama_batch_ext, decltype(&llama_batch_ext_free)> batch(
        llama_batch_ext_init(ctx.get()), llama_batch_ext_free);
    if (!batch) return 3;
    auto vocab = llama_model_get_vocab(model.get());
    // Official Hy-MT2 user/assistant template. Tokenize the text separately.
    const std::string language = to_japanese ? "日语" : "简体中文";
    auto prefix = tokenize(vocab, "<｜hy_begin▁of▁sentence｜><｜hy_User｜>将以下文本翻译为" +
        language + "，注意只需要输出翻译后的结果，不要额外解释：\n\n", true);
    auto suffix = tokenize(vocab, "<｜hy_Assistant｜>", true);
    decode(ctx.get(), batch.get(), 0, prefix);
    if (std::fwrite("EZMT", 1, 4, stdout) != 4 || std::fflush(stdout)) return 4;
    uint32_t size = 0;
    while (std::fread(&size, sizeof(size), 1, stdin) == 1) {
        if (size == 0 || size > max_input_bytes) return 5;
        std::string input(size, '\0');
        if (std::fread(input.data(), 1, size, stdin) != size) return 6;
        auto output = translate(ctx.get(), batch.get(), vocab, prefix, suffix, input);
        uint32_t bytes = uint32_t(output.size());
        if (std::fwrite(&bytes, sizeof(bytes), 1, stdout) != 1 ||
            std::fwrite(output.data(), 1, bytes, stdout) != bytes || std::fflush(stdout)) return 7;
    }
    return 0;
}

#ifdef _WIN32
int wmain(int argc, wchar_t ** argv) {
    const auto japanese = L"ja", chinese = L"zh";
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#else
int main(int argc, char ** argv) {
    const auto japanese = "ja", chinese = "zh";
#endif
    if (argc != 4) return 1;
    const auto language = std::basic_string_view(argv[2]);
    if (language != japanese && language != chinese) return 1;
    try {
#ifdef _WIN32
        ggml_backend_load_all_from_path(".");
#endif
        llama_backend_init();
        int code = run(std::filesystem::path(argv[1]).u8string(), language == japanese,
                       std::stoi(argv[3]));
        llama_backend_free();
        return code;
    } catch (...) {
        return 8;
    }
}
