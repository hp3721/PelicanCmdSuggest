<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('pelican_cmd_suggest_nodes', function (Blueprint $table) {
            $table->unsignedInteger('node_id')->primary();
            $table->foreign('node_id')->references('id')->on('nodes')->cascadeOnDelete();
            $table->string('strategy', 16);
            $table->string('host', 253)->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('pelican_cmd_suggest_nodes');
    }
};
